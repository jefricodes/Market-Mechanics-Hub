import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";

const ALLOWED_TOPICS: Record<string, true> = {
	"Factual Correction": true,
	"Article Suggestion": true,
	"General Inquiry": true,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CREATE_CONTACT_MESSAGES_TABLE = `
	CREATE TABLE IF NOT EXISTS contact_messages (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		email TEXT NOT NULL,
		topic TEXT NOT NULL,
		message TEXT NOT NULL,
		created_at TEXT NOT NULL
	)
`;

const INSERT_CONTACT_MESSAGE = `
	INSERT INTO contact_messages (id, name, email, topic, message, created_at)
	VALUES (?, ?, ?, ?, ?, ?)
`;

interface ContactSubmission {
	id: string;
	name: string;
	email: string;
	topic: string;
	message: string;
	createdAt: string;
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
}

async function parseRequestBody(request: Request): Promise<Record<string, unknown> | null> {
	const contentType = (request.headers.get("content-type") ?? "")
		.split(";", 1)[0]
		.trim()
		.toLowerCase();

	if (contentType === "application/json") {
		try {
			const parsed: unknown = await request.json();
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
				return null;
			}
			const payload: Record<string, unknown> = {};
			for (const [key, value] of Object.entries(parsed)) {
				payload[key] = value;
			}
			return payload;
		} catch {
			return null;
		}
	}

	if (
		contentType === "application/x-www-form-urlencoded" ||
		contentType === "multipart/form-data"
	) {
		try {
			const formData = await request.formData();
			const parsed: Record<string, unknown> = {};
			for (const [key, value] of formData.entries()) {
				if (typeof value === "string") parsed[key] = value;
			}
			return parsed;
		} catch {
			return null;
		}
	}

	return null;
}

function readString(payload: Record<string, unknown>, key: string): string {
	const value = payload[key];
	return typeof value === "string" ? value : "";
}

/**
 * Read server-only secrets from the Worker env, with a process.env fallback
 * for local Node/astro dev. These values are never imported by client code.
 */
function readConfigValue(name: string): string | undefined {
	const runtimeValue: unknown = Reflect.get(env, name);
	if (typeof runtimeValue === "string" && runtimeValue.trim()) {
		return runtimeValue.trim();
	}
	if (typeof process !== "undefined" && process.env) {
		const processValue = process.env[name];
		if (typeof processValue === "string" && processValue.trim()) {
			return processValue.trim();
		}
	}
	return undefined;
}

/**
 * Optional forwarding through Resend. Storage in D1 is the source of truth;
 * a forwarding failure must not fail the reader's submission.
 */
async function forwardContactMessage(submission: ContactSubmission): Promise<void> {
	const apiKey = readConfigValue("RESEND_API_KEY");
	const toEmail = readConfigValue("CONTACT_TO_EMAIL");
	if (!apiKey || !toEmail) return;

	const fromEmail =
		readConfigValue("CONTACT_FROM_EMAIL") ??
		"Market Mechanics Hub <onboarding@resend.dev>";

	const text = [
		"New contact form submission",
		"",
		`Name: ${submission.name}`,
		`Email: ${submission.email}`,
		`Topic: ${submission.topic}`,
		"",
		submission.message,
		"",
		`Submitted: ${submission.createdAt}`,
		`Message ID: ${submission.id}`,
	].join("\n");

	try {
		const response = await fetch("https://api.resend.com/emails", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				from: fromEmail,
				to: [toEmail],
				reply_to: submission.email,
				subject: `[Contact] ${submission.topic} — ${submission.name}`,
				text,
			}),
		});
		if (!response.ok) {
			console.warn(`[contact] Resend forwarding failed with status ${response.status}`);
		}
	} catch (error) {
		console.warn("[contact] Resend forwarding error", error);
	}
}

export const POST: APIRoute = async ({ request }) => {
	const payload = await parseRequestBody(request);
	if (!payload) {
		return jsonResponse({ ok: false, message: "Invalid request." }, 400);
	}

	const name = readString(payload, "name").trim();
	const email = readString(payload, "email").trim();
	const topic = readString(payload, "topic").trim();
	const message = readString(payload, "message").trim();
	const honeypot = readString(payload, "website").trim();

	// Silently accept and discard bot submissions without touching D1.
	if (honeypot) {
		return jsonResponse({ ok: true });
	}

	const errors: Record<string, string> = {};
	if (!name) errors.name = "Please enter your name.";
	else if (name.length > 120) errors.name = "Name must be 120 characters or fewer.";

	if (!email) errors.email = "Please enter your email address.";
	else if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
		errors.email = "Enter a valid email address.";
	}

	if (!Object.hasOwn(ALLOWED_TOPICS, topic)) {
		errors.topic = "Choose a topic.";
	}

	if (!message) errors.message = "Please enter a message.";
	else if (message.length < 10) {
		errors.message = "Message must be at least 10 characters.";
	} else if (message.length > 2000) {
		errors.message = "Message must be 2000 characters or fewer.";
	}

	if (Object.keys(errors).length > 0) {
		return jsonResponse({ ok: false, errors }, 400);
	}

	const db = env.DB;
	if (!db) {
		console.error("[contact] D1 DB binding is not available");
		return jsonResponse(
			{ ok: false, message: "Contact form is temporarily unavailable." },
			500,
		);
	}

	const submission: ContactSubmission = {
		id: crypto.randomUUID(),
		name,
		email,
		topic,
		message,
		createdAt: new Date().toISOString(),
	};

	try {
		await db.prepare(CREATE_CONTACT_MESSAGES_TABLE).run();
		await db
			.prepare(INSERT_CONTACT_MESSAGE)
			.bind(
				submission.id,
				submission.name,
				submission.email,
				submission.topic,
				submission.message,
				submission.createdAt,
			)
			.run();
	} catch (error) {
		console.error("[contact] Failed to store contact message", error);
		return jsonResponse(
			{ ok: false, message: "Unable to save your message right now. Please try again." },
			500,
		);
	}

	await forwardContactMessage(submission);

	return jsonResponse({ ok: true });
};

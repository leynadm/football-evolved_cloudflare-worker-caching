const FIREBASE_FUNCTION_BASE =
	"https://us-central1-myfootballtracker-31e10.cloudfunctions.net";

const ALLOWED_FUNCTIONS = new Set([
	"sharePublicProfile",
	"shareUserMatch",
]);

interface Env {
	RATE_LIMITER: {
		limit(options: { key: string }): Promise<{ success: boolean }>;
	};
}

export default {
	async fetch(
		request: Request,
		env: Env,
		ctx: ExecutionContext
	): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname; // e.g. /api/sharePublicProfile

		const match = path.match(/^\/api\/([a-zA-Z]+)/);
		if (!match || !ALLOWED_FUNCTIONS.has(match[1])) {
			return new Response("Not Found", { status: 404 });
		}

		const functionName = match[1];

		const clientIP = request.headers.get("CF-Connecting-IP") || "unknown";
		const rateLimitKey = `${clientIP}:${functionName}`;

		try {
			const { success } = await env.RATE_LIMITER.limit({ key: rateLimitKey });
			if (!success) {
				return new Response(
					JSON.stringify({ error: "Too many requests. Try again later." }),
					{
						status: 429,
						headers: {
							"Content-Type": "application/json",
							"Retry-After": "60",
						},
					}
				);
			}
		} catch {
			// If rate limiter fails, allow the request through
		}

		const cacheKey = new Request(url.toString(), request);
		const cache = caches.default;
		let cachedResponse = await cache.match(cacheKey);

		if (cachedResponse) {
			return cachedResponse;
		}

		const firebaseUrl = `${FIREBASE_FUNCTION_BASE}/${functionName}${url.search}`;

		const firebaseResponse = await fetch(firebaseUrl, {
			method: request.method,
			headers: {
				"Content-Type": "application/json",
			},
		});

		const responseBody = await firebaseResponse.text();
		const response = new Response(responseBody, {
			status: firebaseResponse.status,
			headers: {
				"Content-Type": "application/json",
				"Access-Control-Allow-Origin": url.origin,
				...(firebaseResponse.ok && {
					"Cache-Control": "public, max-age=300, s-maxage=21600",
				}),
			},
		});

		if (firebaseResponse.ok) {
			ctx.waitUntil(cache.put(cacheKey, response.clone()));
		}

		return response;
	},
};

package io.github.michael04.registration.ai;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import io.github.michael04.registration.ai.ClaudeGateway.Outcome;
import io.github.michael04.registration.common.AiUnavailableException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The only class that talks to the Gemini API: one stateless {@code generateContent} call
 * over the JDK HTTP client. It serves both Gemini models and Google's open Gemma models.
 *
 * <p>Provider failures become the same exceptions as Claude's: {@link AiRateLimitedException} (429),
 * {@link AiUnavailableException} (503) or {@link AiProviderException} (502). Logs contain outcomes, status
 * codes and token counts only, never the key, the prompt, the student's text or the provider's error text.
 */
final class GeminiClient implements AutoCloseable {

	/** @param text the model's JSON, set only when {@code outcome} is COMPLETE; still unvalidated */
	record Result(Outcome outcome, String text, String detail) {
	}

	private static final Logger log = LoggerFactory.getLogger(GeminiClient.class);

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private static final long RETRY_DELAY_MILLIS = 500;

	/** Finish reasons that mean the content was declined, so asking again won't help. */
	private static final Set<String> DECLINED = Set.of("SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII");

	private final GeminiProperties properties;

	private final HttpClient http;


	GeminiClient(GeminiProperties properties) {
		this.properties = properties;
		this.http = HttpClient.newBuilder().connectTimeout(properties.timeout()).build();
	}

	Result generate(String systemPrompt, String userMessage, Map<String, Object> schema) {
		return generate(systemPrompt, List.of(new CourseChatRequest.Message(CourseChatRequest.Role.USER, userMessage)), schema);
	}

	/** @param schema the JSON schema the reply must follow, or {@code null} for plain text */
	Result generate(String systemPrompt, List<CourseChatRequest.Message> messages, Map<String, Object> schema) {
		var config = new LinkedHashMap<String, Object>();
		config.put("maxOutputTokens", properties.maxTokens());
		// MINIMAL is the one level both Gemma 4 (minimal or high only) and Gemini Flash-Lite accept that keeps replies fast.
		config.put("thinkingConfig", Map.of("thinkingLevel", "MINIMAL"));
		if (schema != null) {
			config.put("responseFormat", Map.of("text", Map.of("mimeType", "APPLICATION_JSON", "schema", schema)));
		}
		String body = JSON.writeValueAsString(Map.of(
				"store", false,
				"systemInstruction", Map.of("parts", List.of(Map.of("text", systemPrompt))),
				"contents", messages.stream()
					.map(m -> Map.of("role", m.role() == CourseChatRequest.Role.USER ? "user" : "model", "parts", List.of(Map.of("text", m.text()))))
					.toList(),
				"generationConfig", config));
		if (properties.fallbackModel().isEmpty()) {
			return interpret(send(request(properties.model(), body), properties.maxRetries()));
		}
		try {
			// With a fallback, moving on beats retrying a busy model while the student waits.
			return interpret(send(request(properties.model(), body), 0));
		}
		catch (AiRateLimitedException | AiUnavailableException ex) {
			if (Thread.currentThread().isInterrupted()) {
				throw ex;
			}
			log.warn("Gemini model {} is not available, using {}", properties.model(), properties.fallbackModel());
			return interpret(send(request(properties.fallbackModel(), body), properties.maxRetries()));
		}
	}

	private HttpRequest request(String model, String body) {
		return HttpRequest.newBuilder(URI.create(properties.baseUrl() + "/v1beta/models/" + model + ":generateContent"))
			.timeout(properties.timeout())
			.header("x-goog-api-key", properties.apiKey())
			.header("Content-Type", "application/json")
			.POST(HttpRequest.BodyPublishers.ofString(body))
			.build();
	}

	private String send(HttpRequest request, int maxRetries) {
		for (int attempt = 0;; attempt++) {
			boolean lastAttempt = attempt >= maxRetries;
			try {
				HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
				if (response.statusCode() == 200) {
					return response.body();
				}
				if (response.statusCode() < 500 || lastAttempt) {
					throw translate(response.statusCode(), response.body());
				}
				Thread.sleep(RETRY_DELAY_MILLIS);
			}
			catch (IOException ex) {
				log.warn("Gemini request failed: {} (connection or timeout)", ex.getClass().getSimpleName());
				if (lastAttempt) {
					throw new AiUnavailableException(ex);
				}
			}
			catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
				throw new AiUnavailableException(ex);
			}
		}
	}

	private static RuntimeException translate(int status, String body) {
		log.warn("Gemini request failed with HTTP {}", status);
		if (status == 429) {
			return new AiRateLimitedException("AI provider rate limit reached");
		}
		// Gemini reports a bad key as 400 INVALID_ARGUMENT with reason API_KEY_INVALID, not as 401.
		boolean badKey = status == 401 || status == 403 || (status == 400 && body.contains("API_KEY_INVALID"));
		if (badKey) {
			log.warn("Gemini rejected the API key; check GEMINI_API_KEY");
		}
		if (badKey || status == 503) {
			return new AiUnavailableException(new IOException("Gemini HTTP " + status));
		}
		return new AiProviderException("AI provider error");
	}

	private static Result interpret(String body) {
		JsonNode root;
		try {
			root = JSON.readTree(body);
		}
		catch (JacksonException ex) {
			return new Result(Outcome.MALFORMED, null, "unreadable response");
		}
		JsonNode usage = root.path("usageMetadata");
		JsonNode candidate = root.path("candidates").path(0);
		String finishReason = candidate.path("finishReason").asString("none");
		log.info("Gemini response: finishReason={}, inputTokens={}, outputTokens={}, thinkingTokens={}", finishReason,
				usage.path("promptTokenCount").asInt(0), usage.path("candidatesTokenCount").asInt(0),
				usage.path("thoughtsTokenCount").asInt(0));

		if (root.path("promptFeedback").has("blockReason")) {
			return new Result(Outcome.REFUSED, null, "prompt blocked");
		}
		if (DECLINED.contains(finishReason)) {
			return new Result(Outcome.REFUSED, null, "finish reason " + finishReason);
		}
		if ("MAX_TOKENS".equals(finishReason)) {
			return new Result(Outcome.TRUNCATED, null, "finish reason MAX_TOKENS");
		}
		if (!"STOP".equals(finishReason)) {
			return new Result(Outcome.MALFORMED, null, "unexpected finish reason " + finishReason);
		}
		var text = new StringBuilder();
		for (JsonNode part : candidate.path("content").path("parts")) {
			if (!part.path("thought").asBoolean(false)) {
				text.append(part.path("text").asString(""));
			}
		}
		return text.isEmpty() ? new Result(Outcome.MALFORMED, null, "no text") : new Result(Outcome.COMPLETE, text.toString(), "ok");
	}

	@Override
	public void close() {
		http.close();
	}

}

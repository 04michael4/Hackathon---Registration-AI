package io.github.michael04.registration.ai;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings for {@code AI_PROVIDER=gemini}, bound from {@code app.ai.gemini.*} in application.properties.
 *
 * @param apiKey from env var {@code GEMINI_API_KEY}; blank means Gemini mode returns 503
 * @param model from env var {@code GEMINI_MODEL}
 * @param fallbackModel from env var {@code GEMINI_FALLBACK_MODEL}; answers when {@code model} is overloaded, rate limited
 * or times out. Blank means no fallback
 * @param timeout per HTTP attempt
 * @param maxRetries retries for 5xx and connection errors; 429 is never retried, because the free tier's
 * limits are per minute and per day, so an immediate retry only uses up more quota
 * @param maxTokens output cap per request, including thinking tokens
 * @param baseUrl API endpoint override, used by tests to point at a local fake server
 */
@ConfigurationProperties("app.ai.gemini")
public record GeminiProperties(
		String apiKey,
		String model,
		String fallbackModel,
		Duration timeout,
		Integer maxRetries,
		Long maxTokens,
		String baseUrl) {

	static final String DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com";

	public GeminiProperties {
		apiKey = apiKey == null ? "" : apiKey.trim();
		model = model == null ? "" : model.trim();
		fallbackModel = fallbackModel == null ? "" : fallbackModel.trim();
		timeout = timeout == null ? Duration.ofSeconds(20) : timeout;
		maxRetries = maxRetries == null ? 1 : maxRetries;
		maxTokens = maxTokens == null ? 4096L : maxTokens;
		baseUrl = baseUrl == null || baseUrl.isBlank() ? DEFAULT_BASE_URL : baseUrl.trim();
		// The model name becomes part of the URL path.
		if (!(model + fallbackModel).matches("[A-Za-z0-9._-]*")) {
			throw new IllegalArgumentException("app.ai.gemini.model and fallback-model must be plain model IDs such as gemma-4-26b-a4b-it");
		}
		if (timeout.isNegative() || timeout.isZero()) {
			throw new IllegalArgumentException("app.ai.gemini.timeout must be positive");
		}
		if (maxRetries < 0 || maxRetries > 3) {
			throw new IllegalArgumentException("app.ai.gemini.max-retries must be between 0 and 3");
		}
		if (maxTokens < 256) {
			throw new IllegalArgumentException("app.ai.gemini.max-tokens must be at least 256");
		}
	}

	public boolean hasApiKey() {
		return !apiKey.isEmpty();
	}

	/** Never prints the API key. */
	@Override
	public String toString() {
		return "GeminiProperties[apiKey=" + (hasApiKey() ? "***" : "<missing>") + ", model=" + model + ", fallbackModel=" + fallbackModel + ", timeout=" + timeout
				+ ", maxRetries=" + maxRetries + ", maxTokens=" + maxTokens + ", baseUrl=" + baseUrl + "]";
	}

}

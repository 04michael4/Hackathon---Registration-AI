package io.github.michael04.registration.ai;

import java.util.Map;
import java.util.Optional;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * Preference extraction through Gemini. It fills the same {@link ClaudeExtraction} contract and passes the same
 * {@link ClaudeExtractionValidator}, so everything after this class is identical for both providers.
 */
final class GeminiGateway implements ClaudeGateway {

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private static final Map<String, Object> SCHEMA = GeminiSchema.of(ClaudeExtraction.class);

	private final GeminiClient client;

	GeminiGateway(GeminiProperties properties) {
		this.client = new GeminiClient(properties);
	}

	@Override
	public Reply send(String systemPrompt, String userMessage) {
		GeminiClient.Result result = client.generate(systemPrompt, userMessage, SCHEMA);
		if (result.outcome() != Outcome.COMPLETE) {
			return Reply.of(result.outcome(), result.detail());
		}
		Optional<String> problem = ClaudeExtractionValidator.firstProblem(result.text());
		if (problem.isPresent()) {
			return Reply.of(Outcome.MALFORMED, problem.get());
		}
		try {
			return Reply.complete(JSON.readValue(result.text(), ClaudeExtraction.class));
		}
		catch (JacksonException ex) {
			return Reply.of(Outcome.MALFORMED, "unparseable structured output (" + ex.getClass().getSimpleName() + ")");
		}
	}

	@Override
	public void close() {
		client.close();
	}

}

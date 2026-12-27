package io.github.michael04.registration.ai;

import java.util.Map;

import io.github.michael04.registration.ai.ClaudeGateway.Outcome;

/** Schedule explanations through Gemini, with the same prompt and output checks as {@link AnthropicScheduleExplainer}. */
final class GeminiScheduleExplainer implements ScheduleExplainer, AutoCloseable {

	private static final Map<String, Object> SCHEMA = GeminiSchema.of(ExplainScheduleResponse.class);

	private final GeminiClient client;

	GeminiScheduleExplainer(GeminiProperties properties) {
		this.client = new GeminiClient(properties);
	}

	@Override
	public ExplainScheduleResponse explain(String factsJson) {
		for (int attempt = 0; attempt < 2; attempt++) {
			GeminiClient.Result result = client.generate(AnthropicScheduleExplainer.SYSTEM, factsJson, SCHEMA);
			if (result.outcome() == Outcome.REFUSED) {
				throw new AiOutputInvalidException("AI declined to explain this schedule");
			}
			if (result.outcome() == Outcome.COMPLETE) {
				var explanation = AnthropicScheduleExplainer.parse(result.text());
				if (explanation.isPresent()) {
					return explanation.get();
				}
			}
		}
		throw new AiOutputInvalidException("AI returned unusable schedule explanation");
	}

	@Override
	public void close() {
		client.close();
	}

}

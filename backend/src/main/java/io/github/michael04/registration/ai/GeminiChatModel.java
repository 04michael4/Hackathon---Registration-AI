package io.github.michael04.registration.ai;

import java.util.List;
import java.util.Map;

import io.github.michael04.registration.ai.ClaudeGateway.Outcome;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/** Chat replies through the Gemini API (by default the open model Gemma 4), as a {@link ChatAnswer}. */
final class GeminiChatModel implements CourseChatModel, AutoCloseable {

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private static final Map<String, Object> SCHEMA = GeminiSchema.of(ChatAnswer.class);

	private final GeminiClient client;

	GeminiChatModel(GeminiProperties properties) {
		this.client = new GeminiClient(properties);
	}

	/** Unusable output is asked again once. */
	@Override
	public ChatAnswer reply(String systemPrompt, List<CourseChatRequest.Message> messages) {
		for (int attempt = 0; attempt < 2; attempt++) {
			GeminiClient.Result result = client.generate(systemPrompt, messages, SCHEMA);
			if (result.outcome() == Outcome.REFUSED) {
				break;
			}
			if (result.outcome() == Outcome.COMPLETE) {
				try {
					ChatAnswer answer = JSON.readValue(result.text(), ChatAnswer.class);
					if (answer != null && (answer.kind() == ChatAnswer.Kind.SEARCH || answer.kind() == ChatAnswer.Kind.PLAN
							|| answer.kind() == ChatAnswer.Kind.ANSWER && answer.reply() != null && !answer.reply().isBlank())) {
						return answer;
					}
				}
				catch (JacksonException ex) {
					// asked again below; the model's text is never logged
				}
			}
		}
		throw new AiOutputInvalidException("AI returned no usable chat reply");
	}

	@Override
	public void close() {
		client.close();
	}

}

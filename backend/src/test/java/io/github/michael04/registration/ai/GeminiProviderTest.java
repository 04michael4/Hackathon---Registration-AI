package io.github.michael04.registration.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import io.github.michael04.registration.ai.ClaudeGateway.Outcome;
import io.github.michael04.registration.common.AiUnavailableException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The Gemini path over real HTTP against a local fake server. A fake key; no external call. */
class GeminiProviderTest {

	private static final String VALID_JSON = """
			{"requiredCourses":["CSE 17"],"optionalCourses":[],"optionalCoursesWeight":null,"minCredits":null,"maxCredits":15,
			 "blockedTimes":[{"days":["TUESDAY"],"start":"15:00","end":"18:00"}],
			 "earliestStart":"10:00","earliestStartWeight":3,"latestEnd":null,"latestEndWeight":null,"daysOff":["FRIDAY"],
			 "daysOffWeight":2,"minimizeGapsWeight":null,"minBreakMinutes":null,"minBreakWeight":null,"interestTopics":[],
			 "latestStart":null,"assumptions":[]}
			""";

	private static final String BAD_KEY = "{\"error\":{\"code\":400,\"status\":\"INVALID_ARGUMENT\",\"details\":[{\"reason\":\"API_KEY_INVALID\"}]}}";

	private final FakeAnthropicServer server = new FakeAnthropicServer();

	private final GeminiGateway gateway = new GeminiGateway(properties(0));

	@AfterEach
	void close() {
		gateway.close();
		server.close();
	}

	@Test
	void sendsTheDocumentedRequestAndReadsTheReply() {
		server.enqueue(reply("STOP", VALID_JSON));

		ClaudeGateway.Reply reply = gateway.send("system prompt", "student text");

		assertThat(reply.outcome()).isEqualTo(Outcome.COMPLETE);
		RawPreferences raw = reply.extraction().toRawPreferences();
		assertThat(raw.requiredCourses()).containsExactly("CSE 17");
		assertThat(raw.maxCredits()).isEqualTo(15);
		assertThat(raw.minCredits()).isNull();
		assertThat(raw.daysOff()).containsExactly("FRIDAY");

		var request = server.requests().getFirst();
		assertThat(request.path()).isEqualTo("/v1beta/models/gemini-3.5-flash-lite:generateContent");
		assertThat(request.header("x-goog-api-key")).isEqualTo("test-key-not-real");
		JsonNode body = JsonMapper.shared().readTree(request.body());
		assertThat(body.at("/systemInstruction/parts/0/text").asString()).isEqualTo("system prompt");
		assertThat(body.at("/contents/0/parts/0/text").asString()).isEqualTo("student text");
		assertThat(body.at("/store").asBoolean(true)).isFalse();
		JsonNode format = body.at("/generationConfig/responseFormat/text");
		assertThat(format.path("mimeType").asString()).isEqualTo("APPLICATION_JSON");
		assertThat(format.at("/schema/required").size()).isEqualTo(ClaudeExtractionValidator.requiredProperties().size());
		assertThat(format.at("/schema/properties/minCredits/type").toString()).isEqualTo("[\"integer\",\"null\"]");
		assertThat(format.at("/schema/properties/minCredits/description").asString()).isNotBlank();
		assertThat(format.at("/schema/properties/daysOff/items/enum").size()).isEqualTo(7);
	}

	@Test
	void thoughtPartsAreIgnored() {
		server.enqueue(ok("{\"candidates\":[{\"finishReason\":\"STOP\",\"content\":{\"parts\":[{\"thought\":true,\"text\":\"hmm\"},{\"text\":"
				+ FakeAnthropicServer.jsonString(VALID_JSON) + "}]}}]}"));

		assertThat(gateway.send("s", "u").outcome()).isEqualTo(Outcome.COMPLETE);
	}

	@ParameterizedTest
	@CsvSource({ "MAX_TOKENS,TRUNCATED", "SAFETY,REFUSED", "PROHIBITED_CONTENT,REFUSED", "OTHER,MALFORMED" })
	void finishReasonsMapToOutcomes(String finishReason, Outcome expected) {
		server.enqueue(reply(finishReason, VALID_JSON));

		assertThat(gateway.send("s", "u").outcome()).isEqualTo(expected);
	}

	@Test
	void blockedPromptIsARefusal() {
		server.enqueue(ok("{\"promptFeedback\":{\"blockReason\":\"SAFETY\"}}"));

		assertThat(gateway.send("s", "u").outcome()).isEqualTo(Outcome.REFUSED);
	}

	@ParameterizedTest
	@ValueSource(strings = { "{}", "not json", "[]" })
	void incompleteOutputIsMalformed(String text) {
		server.enqueue(reply("STOP", text));

		assertThat(gateway.send("s", "u").outcome()).isEqualTo(Outcome.MALFORMED);
	}

	@Test
	void invalidDayIsMalformed() {
		server.enqueue(reply("STOP", VALID_JSON.replace("FRIDAY", "FUNDAY")));

		assertThat(gateway.send("s", "u").outcome()).isEqualTo(Outcome.MALFORMED);
	}

	@Test
	void errorsMapToTheSharedExceptions() {
		server.enqueue(http(429, "{}"), http(400, BAD_KEY), http(403, "{}"), http(503, "{}"), http(400, "{}"), http(500, "{}"));

		assertThatThrownBy(() -> gateway.send("s", "u")).isInstanceOf(AiRateLimitedException.class);
		assertThatThrownBy(() -> gateway.send("s", "u")).isInstanceOf(AiUnavailableException.class);
		assertThatThrownBy(() -> gateway.send("s", "u")).isInstanceOf(AiUnavailableException.class);
		assertThatThrownBy(() -> gateway.send("s", "u")).isInstanceOf(AiUnavailableException.class);
		assertThatThrownBy(() -> gateway.send("s", "u")).isInstanceOf(AiProviderException.class);
		assertThatThrownBy(() -> gateway.send("s", "u")).isInstanceOf(AiProviderException.class);
	}

	@Test
	void retriesServerErrorsButNeverRateLimits() {
		try (var retrying = new GeminiGateway(properties(1))) {
			server.enqueue(http(503, "{}"), reply("STOP", VALID_JSON));
			assertThat(retrying.send("s", "u").outcome()).isEqualTo(Outcome.COMPLETE);
			assertThat(server.requests()).hasSize(2);

			server.enqueue(http(429, "{}"));
			assertThatThrownBy(() -> retrying.send("s", "u")).isInstanceOf(AiRateLimitedException.class);
			assertThat(server.requests()).hasSize(3);
		}
	}

	@Test
	void fallbackModelAnswersWhenTheMainModelIsBusyButNotForOtherErrors() {
		var props = new GeminiProperties("k", "main", "backup", Duration.ofSeconds(5), 1, null, server.baseUrl());
		try (var withFallback = new GeminiGateway(props)) {
			for (int status : new int[] { 429, 503 }) {
				server.enqueue(http(status, "{}"), reply("STOP", VALID_JSON));
				assertThat(withFallback.send("s", "u").outcome()).isEqualTo(Outcome.COMPLETE);
			}
			assertThat(server.requests()).extracting(FakeAnthropicServer.Recorded::path).containsExactly(
					"/v1beta/models/main:generateContent", "/v1beta/models/backup:generateContent",
					"/v1beta/models/main:generateContent", "/v1beta/models/backup:generateContent");

			server.enqueue(http(400, "{}"));
			assertThatThrownBy(() -> withFallback.send("s", "u")).isInstanceOf(AiProviderException.class);
			assertThat(server.requests()).hasSize(5);
		}
	}

	@Test
	void timeoutIsUnavailable() {
		var slow = new GeminiProperties("k", "m", "", Duration.ofMillis(200), 0, null, server.baseUrl());
		try (var impatient = new GeminiGateway(slow)) {
			server.enqueue(FakeAnthropicServer.delayed(reply("STOP", VALID_JSON), Duration.ofSeconds(1)));
			assertThatThrownBy(() -> impatient.send("s", "u")).isInstanceOf(AiUnavailableException.class);
		}
	}

	@Test
	void explainerRetriesBadOutputOnceThenReturnsTheExplanation() {
		try (var explainer = new GeminiScheduleExplainer(properties(0))) {
			server.enqueue(reply("STOP", "{\"explanation\":\"\",\"highlights\":[]}"),
					reply("STOP", "{\"explanation\":\"All rules are met.\",\"highlights\":[\"12 credits\"]}"));

			assertThat(explainer.explain("{}")).isEqualTo(new ExplainScheduleResponse("All rules are met.", List.of("12 credits")));

			server.enqueue(reply("SAFETY", "{}"));
			assertThatThrownBy(() -> explainer.explain("{}")).isInstanceOf(AiOutputInvalidException.class);
		}
	}

	@Test
	void providerSelection() {
		var runner = new ApplicationContextRunner().withUserConfiguration(AiConfiguration.class)
			.withPropertyValues("app.ai.provider=gemini", "app.ai.gemini.model=gemini-3.5-flash-lite");

		runner.withPropertyValues("app.ai.gemini.api-key=test-key-not-real").run(ctx -> {
			assertThat(ctx.getBean(PreferenceExtractor.class)).isInstanceOf(ClaudePreferenceExtractor.class);
			assertThat(ctx.getBean(ScheduleExplainer.class)).isInstanceOf(GeminiScheduleExplainer.class);
		});
		// a Claude key must never be used in Gemini mode
		runner.withPropertyValues("app.ai.anthropic.api-key=test-key-not-real").run(ctx -> {
			assertThat(ctx.getBean(PreferenceExtractor.class)).isInstanceOf(UnavailablePreferenceExtractor.class);
			assertThatThrownBy(() -> ctx.getBean(ScheduleExplainer.class).explain("{}")).isInstanceOf(AiUnavailableException.class);
		});
		runner.withPropertyValues("app.ai.gemini.api-key=k", "app.ai.gemini.model= ").run(ctx -> assertThat(ctx).hasFailed());
	}

	@Test
	void propertiesHideTheKeyAndRejectUnsafeModelNames() {
		assertThat(new GeminiProperties("secret-key", "m", null, null, null, null, null).toString()).doesNotContain("secret-key");
		assertThatThrownBy(() -> new GeminiProperties("k", "../other?x=1", null, null, null, null, null))
			.isInstanceOf(IllegalArgumentException.class);
	}

	private GeminiProperties properties(int maxRetries) {
		return new GeminiProperties("test-key-not-real", "gemini-3.5-flash-lite", "", Duration.ofSeconds(5), maxRetries, null, server.baseUrl());
	}

	private static FakeAnthropicServer.Response reply(String finishReason, String text) {
		return ok("{\"candidates\":[{\"finishReason\":\"" + finishReason + "\",\"content\":{\"parts\":[{\"text\":"
				+ FakeAnthropicServer.jsonString(text) + "}]}}],\"usageMetadata\":{\"promptTokenCount\":10,\"candidatesTokenCount\":5}}");
	}

	private static FakeAnthropicServer.Response ok(String body) {
		return http(200, body);
	}

	private static FakeAnthropicServer.Response http(int status, String body) {
		return new FakeAnthropicServer.Response(status, body, Map.of(), Duration.ZERO);
	}

}

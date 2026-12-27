package io.github.michael04.registration.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import io.github.michael04.registration.ai.CourseChatRequest.Message;
import io.github.michael04.registration.ai.CourseChatRequest.Role;
import io.github.michael04.registration.course.CourseSummary;
import io.github.michael04.registration.course.DummyCourseCatalog;
import io.github.michael04.registration.course.DummySectionCatalog;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** {@code POST /api/chat} through the whole application, against a local fake of the Gemini API. */
@SpringBootTest
@AutoConfigureMockMvc
class CourseChatIntegrationTest {

	private static final FakeAnthropicServer SERVER = new FakeAnthropicServer();

	@DynamicPropertySource
	static void geminiAgainstFakeServer(DynamicPropertyRegistry registry) {
		registry.add("app.ai.provider", () -> "gemini");
		registry.add("app.ai.gemini.api-key", () -> "test-key-not-real");
		registry.add("app.ai.gemini.base-url", SERVER::baseUrl);
		registry.add("app.ai.gemini.max-retries", () -> "0");
	}

	@Autowired
	private MockMvc mvc;

	@BeforeEach
	void clear() {
		SERVER.clearQueued();
	}

	@AfterAll
	static void stop() {
		SERVER.close();
	}

	@Test
	void theModelReceivesCatalogFactsAndTheConversation() throws Exception {
		SERVER.enqueue(reply("PHY 011 meets Monday, Wednesday and Friday."));

		ask("""
				{"term":"2027-SPRING","messages":[{"role":"USER","text":"Hi"},{"role":"ASSISTANT","text":"Hello!"},
				 {"role":"USER","text":"When is phy 11?"}]}""")
			.andExpect(status().isOk())
			.andExpect(jsonPath("$.reply").value("PHY 011 meets Monday, Wednesday and Friday."));

		JsonNode body = JsonMapper.shared().readTree(SERVER.requests().getLast().body());
		String prompt = body.at("/systemInstruction/parts/0/text").asString();
		assertThat(prompt).contains("CSE 017 | Programming and Data Structures | 3 credits | 010 Mon/Wed/Fri 09:00-09:50")
			.contains("LAB 011 (taken with 010): Tue 13:00-15:50");
		assertThat(body.at("/contents/1/role").asString()).isEqualTo("model");
		assertThat(body.at("/contents/2/parts/0/text").asString()).isEqualTo("When is phy 11?");
		assertThat(body.at("/generationConfig").has("responseFormat")).isTrue();
	}

	@Test
	void inventedCourseCodesAreFlagged() throws Exception {
		SERVER.enqueue(reply("Take CSE 017 and CSE 555."));

		ask(question("What should I take?")).andExpect(status().isOk())
			.andExpect(jsonPath("$.reply").value(containsString("could not find CSE 555 in its course data")));
	}

	@Test
	void aReplyThatMiscopiesATimeIsAskedAgainAndThenMarked() throws Exception {
		int before = SERVER.requests().size();
		SERVER.enqueue(reply("CSE 017 meets 09:00-01:50."), reply("CSE 017 meets 09:00-09:50."));
		ask(question("When is CSE 17?")).andExpect(jsonPath("$.reply").value("CSE 017 meets 09:00-09:50."));
		assertThat(SERVER.requests()).hasSize(before + 2);

		SERVER.enqueue(reply("CSE 017 meets 09:00-01:50."), reply("CSE 017 meets 09:00-01:50."));
		ask(question("When is CSE 17?")).andExpect(jsonPath("$.reply").value(containsString("don't match Syllo's course data")));
	}

	@ParameterizedTest
	@CsvSource(delimiter = '|', textBlock = """
			CSE 017: Programming and Data Structures, 1:00 PM to 2:15 PM | true
			CSE 109: Programming and Data Structures                     | false
			CSE 109 meets 10:00-10:50                                    | false
			PHY 011 has a lab at 13:00-15:50                             | true
			Nothing before 08:30, as you asked                           | true
			Take CSE 017 before CSE 109, Systems Software                | true
			""")
	void timesAndTitlesMustBelongToTheCourse(String text, boolean expected) {
		var courses = new DummyCourseCatalog().listCourses(DummyCourseCatalog.TERM);
		var sections = new DummySectionCatalog().sectionsFor(DummyCourseCatalog.TERM, courses.stream().map(CourseSummary::courseId).toList());

		assertThat(new ChatReplyChecker(courses, sections).agrees(text, List.of(new Message(Role.USER, "Not before 8:30"))))
			.isEqualTo(expected);
	}

	@Test
	void listQuestionsAreAnsweredByJavaFromTheSearchForm() throws Exception {
		SERVER.enqueue(raw("""
				{"kind":"SEARCH","reply":"CSE 555 is great","subjects":["cse"],"keywords":[],"minCredits":3,"maxCredits":3,
				 "minNumber":null,"maxNumber":null,"daysToAvoid":["FRIDAY"],"earliestStart":null,"latestEnd":null,
				 "timeScope":"ALL_MEETINGS","sort":"COURSE_CODE"}"""));

		ask(question("3 credit CSE without Friday?")).andExpect(status().isOk())
			.andExpect(jsonPath("$.reply").value(containsString("Found 3 courses in Syllo's data for: CSE; 3 credits; no classes, labs included, on Friday.")))
			.andExpect(jsonPath("$.reply").value(containsString("CSE 017 Programming and Data Structures (3 credits): Lecture 011 Tue/Thu 13:00")))
			.andExpect(jsonPath("$.reply").value(not(containsString("CSE 555"))));
	}

	@Test
	void aPlanRequestIsHandedBackForTheSchedulingEngine() throws Exception {
		// One message: the student's exact words, not the model's version.
		SERVER.enqueue(raw(plan("CSE 109 after noon")));
		ask(question("i want cse109 before 12pm")).andExpect(status().isOk())
			.andExpect(jsonPath("$.planRequest").value("i want cse109 before 12pm"))
			.andExpect(jsonPath("$.reply").isNotEmpty());

		// A follow-up needs the model's summary of the conversation.
		SERVER.enqueue(raw(plan("CSE 109 and MATH 021, no Friday")));
		ask("""
				{"term":"2027-SPRING","messages":[{"role":"USER","text":"I want CSE 109 and MATH 21"},{"role":"ASSISTANT","text":"Here."},
				 {"role":"USER","text":"no friday please"}]}""")
			.andExpect(jsonPath("$.planRequest").value("CSE 109 and MATH 021, no Friday"));

		SERVER.enqueue(raw(plan(" ")));
		ask(question("x".repeat(3000))).andExpect(jsonPath("$.planRequest").value("x".repeat(2000)));

		SERVER.enqueue(reply("Hello!"));
		ask(question("Hi")).andExpect(jsonPath("$.planRequest").doesNotExist());
	}

	@Test
	void otherProvidersTreatEveryMessageAsAPlanRequest() {
		var messages = List.of(new Message(Role.USER, "I want CSE 109"));
		var claude = new ClaudeProperties("test-key-not-real", null, null, null, null, null);
		var noKey = new ClaudeProperties(null, null, null, null, null, null);
		var gemini = new GeminiProperties(null, null, null, null, null, null, null);
		var config = new AiConfiguration();

		assertThat(config.courseChatModel("claude", claude, gemini).reply("", messages).planRequest()).isEqualTo("I want CSE 109");
		assertThat(config.courseChatModel("dummy", noKey, gemini).reply("", messages).kind()).isEqualTo(ChatAnswer.Kind.PLAN);
		assertThatThrownBy(() -> config.courseChatModel("claude", noKey, gemini).reply("", messages))
			.isInstanceOf(io.github.michael04.registration.common.AiUnavailableException.class);
	}

	@Test
	void unusableOutputIsAskedAgainOnceThen502() throws Exception {
		SERVER.enqueue(raw("not json"), reply("Hello!"));
		ask(question("Hi")).andExpect(status().isOk()).andExpect(jsonPath("$.reply").value("Hello!"));

		SERVER.enqueue(raw("{}"), reply(" "));
		ask(question("Hi")).andExpect(status().isBadGateway());
	}

	@Test
	void providerFailuresUseTheSharedStatuses() throws Exception {
		var busy = new FakeAnthropicServer.Response(429, "{}", Map.of(), Duration.ZERO);
		SERVER.enqueue(busy, busy); // the main model and its fallback
		ask(question("Hi")).andExpect(status().isTooManyRequests());
	}

	@ParameterizedTest
	@ValueSource(strings = { "{}", "{\"term\":\"2027-SPRING\",\"messages\":[]}", "{\"term\":\"2027-SPRING\",\"messages\":[null]}",
			"{\"term\":\"2027-SPRING\",\"messages\":[{\"role\":\"SYSTEM\",\"text\":\"x\"}]}",
			"{\"term\":\"2027-SPRING\",\"messages\":[{\"role\":\"USER\",\"text\":\" \"}]}" })
	void invalidBodiesAre400(String body) throws Exception {
		ask(body).andExpect(status().isBadRequest());
	}

	@ParameterizedTest
	@ValueSource(strings = { "{\"term\":\"2099-FALL\",\"messages\":[{\"role\":\"USER\",\"text\":\"Hi\"}]}",
			"{\"term\":\"2027-SPRING\",\"messages\":[{\"role\":\"USER\",\"text\":\"Hi\"},{\"role\":\"ASSISTANT\",\"text\":\"Hi\"}]}" })
	void unknownTermOrWrongOrderIs422(String body) throws Exception {
		ask(body).andExpect(status().isUnprocessableContent());
	}

	@Test
	void coursesNamedByCodeComeBeforeTopicMatches() {
		var all = new DummyCourseCatalog().listCourses(DummyCourseCatalog.TERM);
		var found = CourseChatService.relevant(all, List.of(new Message(Role.USER, "Is eco1 harder than calculus?")));

		assertThat(found).extracting(CourseSummary::courseId).containsExactly("ECO-001", "MATH-021", "MATH-022");
	}

	@Test
	void difficultyUsesThePlannersTenPointScale() {
		assertThat(CourseChatService.tenPoint(new BigDecimal("2.95"))).isEqualByComparingTo("5.4");
		assertThat(CourseChatService.tenPoint(new BigDecimal("5.00"))).isEqualByComparingTo("10");
	}

	private ResultActions ask(String body) throws Exception {
		return mvc.perform(post("/api/chat").contentType("application/json").content(body));
	}

	private static String question(String text) {
		return "{\"term\":\"2027-SPRING\",\"messages\":[{\"role\":\"USER\",\"text\":\"" + text + "\"}]}";
	}

	private static String plan(String request) {
		return JsonMapper.shared().writeValueAsString(ChatAnswer.plan(request));
	}

	/** An ANSWER, with every search field empty. */
	private static FakeAnthropicServer.Response reply(String text) {
		return raw(JsonMapper.shared().writeValueAsString(ChatAnswer.answer(text)));
	}

	private static FakeAnthropicServer.Response raw(String text) {
		return new FakeAnthropicServer.Response(200, "{\"candidates\":[{\"finishReason\":\"STOP\",\"content\":{\"parts\":[{\"text\":"
				+ FakeAnthropicServer.jsonString(text) + "}]}}]}", Map.of(), Duration.ZERO);
	}

}

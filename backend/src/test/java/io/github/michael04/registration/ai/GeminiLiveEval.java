package io.github.michael04.registration.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import io.github.michael04.registration.course.DummyCourseCatalog;

/**
 * LIVE evaluation against the real Gemini API, with the same cases and pass mark as {@link ClaudeLiveEval}.
 * Never part of the normal build: the name doesn't match Surefire's patterns, and it needs both variables.
 *
 * It tests {@code GEMINI_MODEL} alone, without the fallback, so the score belongs to one model.
 *
 * <pre>
 * RUN_LIVE_AI=true ./mvnw test -Dtest=GeminiLiveEval -Dsurefire.failIfNoSpecifiedTests=false
 * </pre>
 */
@EnabledIfEnvironmentVariable(named = "RUN_LIVE_AI", matches = "true")
@EnabledIfEnvironmentVariable(named = "GEMINI_API_KEY", matches = ".+")
class GeminiLiveEval {

	private static final double MIN_PASS_RATE = 0.8;

	/** Keeps the run under the free tier's per-minute request limit. */
	private static final Duration PAUSE = Duration.ofSeconds(5);

	@Test
	void geminiMeetsTheEvaluationExpectations() throws InterruptedException {
		String model = System.getenv().getOrDefault("GEMINI_MODEL", "gemma-4-26b-a4b-it");
		var props = new GeminiProperties(System.getenv("GEMINI_API_KEY"), model, "", Duration.ofSeconds(30), 1, 4096L, null);
		var assembler = new PreferenceAssembler(new CourseMentionResolver(new DummyCourseCatalog()));
		List<EvalCases.Case> cases = EvalCases.load();
		List<String> report = new ArrayList<>();
		int passed = 0;

		try (var extractor = new ClaudePreferenceExtractor(new GeminiGateway(props), ClaudePreferenceExtractor.loadSystemPrompt())) {
			for (EvalCases.Case c : cases) {
				List<String> problems;
				try {
					problems = EvalCases.check(c, assembler.assemble(DummyCourseCatalog.TERM, extractor.extract(c.text())));
				}
				catch (RuntimeException ex) {
					problems = List.of("request failed: " + ex.getClass().getSimpleName());
				}
				if (problems.isEmpty()) {
					passed++;
				}
				report.add((problems.isEmpty() ? "PASS  " : "FAIL  ") + c.id()
						+ (problems.isEmpty() ? "" : "\n        - " + String.join("\n        - ", problems)));
				Thread.sleep(PAUSE.toMillis());
			}
		}

		System.out.println("\n=== Gemini live evaluation (" + model + "): " + passed + "/" + cases.size() + " passed ===");
		report.forEach(System.out::println);
		assertThat((double) passed / cases.size()).as("pass rate").isGreaterThanOrEqualTo(MIN_PASS_RATE);
	}

}

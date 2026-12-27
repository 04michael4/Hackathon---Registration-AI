package io.github.michael04.registration.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.Test;

import io.github.michael04.registration.ai.ChatAnswer.Sort;
import io.github.michael04.registration.ai.ChatAnswer.TimeScope;
import io.github.michael04.registration.course.CourseSummary;
import io.github.michael04.registration.course.DummyCourseCatalog;
import io.github.michael04.registration.course.DummySectionCatalog;
import io.github.michael04.registration.course.PredictedRating;

class CourseChatSearchTest {

	private static final List<CourseSummary> COURSES = new DummyCourseCatalog().listCourses(DummyCourseCatalog.TERM);

	private static final Map<String, PredictedRating> RATINGS = Map.of("CSE-109", rating("4.0", "2.0"), "CSE-017", rating("3.0", "4.0"),
			"MATH-021", rating("5.0", "3.0"));

	@Test
	void sortsByRatingAndPutsUnratedCoursesLast() {
		assertThat(codes(run(List.of("CSE", "MATH"), List.of(), null, null, null, TimeScope.ALL_MEETINGS, Sort.EASIEST)))
			.containsExactly("CSE 109", "MATH 021", "CSE 017", "CSE 140", "MATH 022");
		assertThat(codes(run(List.of("CSE", "MATH"), List.of(), null, null, null, TimeScope.ALL_MEETINGS, Sort.BEST_RATED)))
			.startsWith("MATH 021", "CSE 109", "CSE 017");
	}

	@Test
	void requiredLabsCountUnlessOnlyLecturesMatter() {
		// PHY 011: lecture Mon/Wed/Fri, required Tuesday lab
		var tuesday = List.of(DayOfWeek.TUESDAY);
		String all = run(List.of("PHY"), List.of(), tuesday, null, null, TimeScope.ALL_MEETINGS, Sort.COURSE_CODE);
		String lectures = run(List.of("PHY"), List.of(), tuesday, null, null, TimeScope.LECTURES_ONLY, Sort.COURSE_CODE);

		assertThat(codes(lectures)).containsExactly("PHY 011");
		assertThat(lectures).contains("no lectures on Tuesday");
		assertThat(all).doesNotContain("(4 credits): Lecture 010 Mon/Wed/Fri 10:00–10:50\n");
	}

	@Test
	void timeAndTopicFilters() {
		assertThat(codes(run(List.of(), List.of("calculus"), null, "13:00", null, TimeScope.ALL_MEETINGS, Sort.COURSE_CODE)))
			.containsExactly("MATH 021", "MATH 022");
		assertThat(run(List.of("ENGL"), List.of(), null, null, "09:00", TimeScope.ALL_MEETINGS, Sort.COURSE_CODE))
			.contains("no classes, labs included, after 09:00", "08:00–08:50");
	}

	@Test
	void noMatchSaysWhichFiltersApplied() {
		assertThat(run(List.of("ART"), List.of(), null, null, null, TimeScope.ALL_MEETINGS, Sort.COURSE_CODE))
			.startsWith("No course in Syllo's data fits this search: ART.");
	}

	@Test
	void anUnusableTimeIsNotClaimedAsAFilter() {
		assertThat(run(List.of("CSE"), List.of(), null, "ten", null, TimeScope.ALL_MEETINGS, Sort.COURSE_CODE)).contains("for: CSE.");
	}

	private static String run(List<String> subjects, List<String> keywords, List<DayOfWeek> avoid, String earliest, String latest,
			TimeScope scope, Sort sort) {
		var query = new ChatAnswer(ChatAnswer.Kind.SEARCH, "", "", subjects, keywords, Optional.empty(), Optional.empty(), Optional.empty(),
				Optional.empty(), avoid == null ? List.of() : avoid, Optional.ofNullable(earliest), Optional.ofNullable(latest), scope, sort);
		var sections = new DummySectionCatalog().sectionsFor(DummyCourseCatalog.TERM, COURSES.stream().map(CourseSummary::courseId).toList());
		return CourseChatSearch.run(query, COURSES, sections, RATINGS);
	}

	private static List<String> codes(String text) {
		return text.lines().filter(l -> l.startsWith("• ")).map(l -> l.substring(2).replaceFirst("^(\\w+ \\d+).*", "$1")).toList();
	}

	private static PredictedRating rating(String quality, String difficulty) {
		return new PredictedRating(new BigDecimal(quality), new BigDecimal(difficulty), "HIGH", "PREDICTED", 1, 1);
	}

}

package io.github.michael04.registration.course;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.equalTo;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

import io.github.michael04.registration.common.json.JsonConfiguration;

/** Predicted ratings appear on course search and detail, instructors fill the sections, and a course without a prediction shows null. */
@WebMvcTest(CourseController.class)
@Import({CourseService.class, DummyCourseCatalog.class, DummySectionCatalog.class, JsonConfiguration.class, CourseRatingsControllerTest.Ratings.class})
class CourseRatingsControllerTest {

	private static final PredictedRating CSE_017 = new PredictedRating(new BigDecimal("3.66"), new BigDecimal("2.95"), "MEDIUM", "PREDICTED", 1, 1);

	@TestConfiguration
	static class Ratings {

		@Bean
		RatingCatalog ratingCatalog() {
			return new RatingCatalog() {
				@Override
				public Map<String, PredictedRating> courseRatings(String term, List<String> courseIds) {
					return courseIds.contains("CSE-017") ? Map.of("CSE-017", CSE_017) : Map.of();
				}

				@Override
				public Map<String, List<InstructorRating>> instructorsByCrn(String term, String courseId) {
					return "CSE-017".equals(courseId) ? Map.of("41001", List.of(
							new InstructorRating("Testwick, Alder", new BigDecimal("3.66"), new BigDecimal("2.95"), "MEDIUM", 12, true),
							new InstructorRating("Quillon, Bree", null, null, null, null, false))) : Map.of();
				}

				@Override
				public Map<String, List<YearRating>> yearlyHistory(List<String> instructorNames) {
					return instructorNames.contains("Testwick, Alder") ? Map.of("Testwick, Alder", List.of(
							new YearRating(2024, new BigDecimal("3.20"), new BigDecimal("3.40"), 2, true),
							new YearRating(2025, new BigDecimal("3.90"), new BigDecimal("2.80"), 9, false))) : Map.of();
				}

				@Override
				public Map<String, ObservedRating> observedRatings(List<String> instructorNames) {
					return instructorNames.contains("Testwick, Alder") ? Map.of("Testwick, Alder",
							new ObservedRating("Testwick, Alder", new BigDecimal("4.4"), new BigDecimal("3.1"), null, 20, false,
									"https://ratings.example/1", "Computer Science", false, java.time.Instant.parse("2026-10-17T21:38:33Z"))) : Map.of();
				}
			};
		}

	}

	@Autowired
	MockMvc mvc;

	@Test
	void searchShowsThePredictedRatingOrNull() throws Exception {
		mvc.perform(get("/api/courses").param("term", "2027-SPRING")).andExpect(status().isOk())
			.andExpect(jsonPath("$.items[?(@.courseId=='CSE-017')].predictedRating.quality").value(contains(3.66)))
			.andExpect(jsonPath("$.items[?(@.courseId=='CSE-017')].predictedRating.basis").value(contains("PREDICTED")))
			.andExpect(jsonPath("$.items[?(@.courseId=='MATH-021')].predictedRating").value(contains(nullValue())));
	}

	@Test
	void detailShowsTheCourseRatingAndEachInstructorWithoutInventingNumbers() throws Exception {
		mvc.perform(get("/api/courses/CSE-017").param("term", "2027-SPRING")).andExpect(status().isOk())
			.andExpect(jsonPath("$.predictedRating.difficulty").value(2.95))
			.andExpect(jsonPath("$.predictedRating.confidence").value("MEDIUM"))
			.andExpect(jsonPath("$.sections[?(@.crn=='41001')].instructors[*]").value(contains("Testwick, Alder", "Quillon, Bree")))
			.andExpect(jsonPath("$.sections[?(@.crn=='41001')].instructorRatings[*].courseSpecific").value(contains(true, false)))
			.andExpect(jsonPath("$.sections[?(@.crn=='41001')].instructorRatings[*].predictedQuality").value(contains(equalTo(3.66), nullValue())));
	}

	@Test
	void detailShowsTheYearlyHistoryOfInstructorsThatHaveOneOnly() throws Exception {
		mvc.perform(get("/api/courses/CSE-017").param("term", "2027-SPRING")).andExpect(status().isOk())
			.andExpect(jsonPath("$.ratingHistory[*].name").value(contains("Testwick, Alder")))
			.andExpect(jsonPath("$.ratingHistory[0].years[*].year").value(contains(2024, 2025)))
			.andExpect(jsonPath("$.ratingHistory[0].years[0].quality").value(3.20))
			.andExpect(jsonPath("$.ratingHistory[0].years[0].lowSample").value(true))
			.andExpect(jsonPath("$.ratingHistory[0].years[1].ratings").value(9));
	}

	@Test
	void detailShowsObservedRatingsApartFromPredictionsAndLeavesUnknownValuesNull() throws Exception {
		mvc.perform(get("/api/courses/CSE-017").param("term", "2027-SPRING")).andExpect(status().isOk())
			.andExpect(jsonPath("$.observedRatings[*].name").value(contains("Testwick, Alder")))
			.andExpect(jsonPath("$.observedRatings[0].rating").value(4.4))
			.andExpect(jsonPath("$.observedRatings[0].wouldTakeAgainPercent").value(nullValue()))
			.andExpect(jsonPath("$.observedRatings[0].matchConfirmed").value(false))
			.andExpect(jsonPath("$.observedRatings[0].fetchedAt").value("2026-10-17T21:38:33Z"));
	}

	@Test
	void aCourseWithoutRatingsHasNullAndEmptyLists() throws Exception {
		mvc.perform(get("/api/courses/MATH-021").param("term", "2027-SPRING")).andExpect(status().isOk())
			.andExpect(jsonPath("$.predictedRating").value(nullValue()))
			.andExpect(jsonPath("$.sections[0].instructorRatings").isEmpty())
			.andExpect(jsonPath("$.ratingHistory").isEmpty())
			.andExpect(jsonPath("$.observedRatings").isEmpty())
			.andExpect(jsonPath("$.requirements").value(nullValue()));
	}

}

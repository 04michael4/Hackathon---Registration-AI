package io.github.michael04.registration.course;

import java.util.List;
import java.util.Map;

/**
 * Predicted ratings and instructors for the served courses. Supplementary: when the data is missing or unavailable the catalog returns
 * empty results and the course endpoints still work.
 */
public interface RatingCatalog {

	/** Predicted rating per course ID, only for courses that have one. */
	Map<String, PredictedRating> courseRatings(String term, List<String> courseIds);

	/** The instructors of a course's sections by CRN, ordered by name, with their predictions. */
	Map<String, List<InstructorRating>> instructorsByCrn(String term, String courseId);

	/** Each named instructor's stored yearly ratings, oldest first, only for names that have any. Empty when unavailable. */
	default Map<String, List<YearRating>> yearlyHistory(List<String> instructorNames) {
		return Map.of();
	}

	/** Each named instructor's Rate My Professors profile, only for names matched to one. Empty when unavailable. */
	default Map<String, ObservedRating> observedRatings(List<String> instructorNames) {
		return Map.of();
	}

}

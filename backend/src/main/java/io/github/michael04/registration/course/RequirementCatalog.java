package io.github.michael04.registration.course;

import java.util.Optional;

/** Structured requirements of the served courses. Supplementary: empty when the data is missing or cannot be read. */
public interface RequirementCatalog {

	Optional<CourseRequirements> requirementsFor(String term, String courseId);

}

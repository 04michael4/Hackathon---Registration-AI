package io.github.michael04.registration.course;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

/** The messages are copied from catalog_serving.course_condition (data/catalog-serving/V1__catalog_serving.sql). */
class CreditExclusionsTest {

	private static CourseCondition condition(String code, String message) {
		return new CourseCondition(code, message, "CATALOG", "UNVERIFIED");
	}

	@Test
	void readsOneOrSeveralCoursesFromTheNoCreditSentence() {
		assertThat(CreditExclusions.excludedCourseIds(List.of(
				condition("CREDIT_EXCLUSION", "No credit for both this course and MKT 325.")))).containsExactly("MKT-325");
		assertThat(CreditExclusions.excludedCourseIds(List.of(
				condition("CREDIT_EXCLUSION", "No credit for both this course and CSE 398-052 / DSCI 421 / ECE 303 / ECE 403."))))
			.containsExactly("CSE-398-052", "DSCI-421", "ECE-303", "ECE-403");
	}

	@Test
	void ignoresEarlierCreditAndOtherConditions() {
		assertThat(CreditExclusions.excludedCourseIds(List.of(
				condition("CREDIT_EXCLUSION", "Cannot be taken with existing credit for CSE 007."),
				condition("PREREQUISITE", "Prerequisite: MKT 111 and ECO 146")))).isEmpty();
	}

}

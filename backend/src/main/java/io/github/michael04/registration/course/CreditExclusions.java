package io.github.michael04.registration.course;

import java.util.Collection;
import java.util.Set;
import java.util.TreeSet;

/**
 * Reads which courses a course can't be taken together with from its {@code CREDIT_EXCLUSION} conditions, e.g. ECO-325 and MKT-325, one
 * class under two codes.
 *
 * <p>{@code catalog_serving.course_condition} has no column for the other course, so its ID comes from the sentence the view builds:
 * "No credit for both this course and CSE 498 / DSCI 421." The other exclusion sentence, "Cannot be taken with existing credit for ...",
 * is about earlier semesters, so it isn't a rule for one schedule and is ignored here.
 */
public final class CreditExclusions {

	static final String CODE = "CREDIT_EXCLUSION";

	static final String PREFIX = "No credit for both this course and ";

	private CreditExclusions() {
	}

	/** Course IDs such as {@code MKT-325}, sorted. Empty when there are none. */
	public static Set<String> excludedCourseIds(Collection<CourseCondition> conditions) {
		Set<String> ids = new TreeSet<>();
		for (CourseCondition condition : conditions) {
			String message = condition.message();
			if (!CODE.equals(condition.code()) || message == null || !message.startsWith(PREFIX)) {
				continue;
			}
			String courses = message.substring(PREFIX.length());
			if (courses.endsWith(".")) {
				courses = courses.substring(0, courses.length() - 1);
			}
			for (String course : courses.split("/")) {
				if (!course.isBlank()) {
					ids.add(course.trim().replaceFirst("\\s+", "-"));
				}
			}
		}
		return ids;
	}

}

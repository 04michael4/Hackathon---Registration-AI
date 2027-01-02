package io.github.michael04.registration.course;

import java.util.List;

/**
 * One node of a prerequisite rule, with AND and OR kept exactly as stored. Either a group ({@code op} and {@code args}) or a single course
 * ({@code courseId}).
 *
 * @param op {@code AND} or {@code OR} for a group; {@code null} for a course
 * @param args the parts of a group; empty for a course
 * @param title the course's title, or {@code null} when the catalog has none
 * @param concurrent true when the course may be taken in the same term
 */
public record PrerequisiteRule(String op, List<PrerequisiteRule> args, String courseId, String title, boolean concurrent) {

	public PrerequisiteRule {
		args = args == null ? List.of() : List.copyOf(args);
	}

	public static PrerequisiteRule group(String op, List<PrerequisiteRule> args) {
		return new PrerequisiteRule(op, args, null, null, false);
	}

	public static PrerequisiteRule course(String courseId, String title, boolean concurrent) {
		return new PrerequisiteRule(null, List.of(), courseId, title, concurrent);
	}

}

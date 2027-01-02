package io.github.michael04.registration.course;

import java.util.List;

/** Search suggestions while the student types ({@code GET /api/courses/suggest}), best match first. */
public record CourseSuggestResponse(List<Item> items) {

	public record Item(String courseId, String title, int credits) {
	}

}

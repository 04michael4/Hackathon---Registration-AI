package io.github.michael04.registration.ai;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * @param reply plain text
 * @param planRequest set only when the student asked to plan courses: the complete request (at most 2,000 characters), ready
 *     for {@code POST /api/preferences/extract}. Omitted otherwise.
 */
public record CourseChatResponse(String reply, @JsonInclude(JsonInclude.Include.NON_NULL) String planRequest) {

	CourseChatResponse(String reply) {
		this(reply, null);
	}

}

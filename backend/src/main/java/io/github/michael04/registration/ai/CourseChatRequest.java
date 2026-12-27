package io.github.michael04.registration.ai;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * Body of {@code POST /api/chat}. The server keeps no history, so the client sends the recent conversation, oldest
 * first, ending with the student's question.
 */
public record CourseChatRequest(
		@NotBlank String term,
		@NotEmpty @Size(max = 11) List<@NotNull @Valid Message> messages) {

	public enum Role { USER, ASSISTANT }

	public record Message(@NotNull Role role, @NotBlank @Size(max = 4000) String text) {
	}

}

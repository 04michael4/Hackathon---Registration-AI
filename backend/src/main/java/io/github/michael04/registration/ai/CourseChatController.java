package io.github.michael04.registration.ai;

import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import jakarta.validation.Valid;

/** {@code POST /api/chat}: see docs/api-contract.md, endpoint 10. */
@RestController
public class CourseChatController {

	private final CourseChatService service;

	public CourseChatController(CourseChatService service) {
		this.service = service;
	}

	@PostMapping("/api/chat")
	public CourseChatResponse chat(@Valid @RequestBody CourseChatRequest request) {
		return service.chat(request);
	}

}

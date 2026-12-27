package io.github.michael04.registration.ai;

import java.util.List;

/** Answers one chat question, or turns it into a search. The prompt carries every course fact the model may use. */
interface CourseChatModel {

	ChatAnswer reply(String systemPrompt, List<CourseChatRequest.Message> messages);

}

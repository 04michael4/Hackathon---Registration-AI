package io.github.michael04.registration.ai;

import java.time.DayOfWeek;
import java.util.List;
import java.util.Optional;

import com.fasterxml.jackson.annotation.JsonPropertyDescription;

/**
 * What the chat model returns: its own answer, a filled-in search form, or a request to plan. For a search the model lists
 * nothing; {@link CourseChatSearch} runs it on the catalog and writes the result. For a plan it only restates the request;
 * preference extraction and the scheduling engine do the rest.
 */
record ChatAnswer(
		@JsonPropertyDescription("PLAN when the student wants to take or schedule courses, or states rules for their own schedule. SEARCH when the student wants to find, list, count, filter or rank courses. ANSWER for everything else, including questions about specific named courses.")
		Kind kind,
		@JsonPropertyDescription("The reply to the student when kind is ANSWER. Empty for SEARCH and PLAN.")
		String reply,
		@JsonPropertyDescription("PLAN: the whole request as one message in the student's own words, including earlier wishes that still apply. Empty otherwise.")
		String planRequest,
		@JsonPropertyDescription("SEARCH: subject codes such as CSE or MATH; computer science is CSE. Empty for any subject.")
		List<String> subjects,
		@JsonPropertyDescription("SEARCH: topic words that would appear in course titles, with close synonyms (e.g. security -> security, cybersecurity). Empty if no topic is given. Never put subject codes, days or words like easy here.")
		List<String> keywords,
		@JsonPropertyDescription("SEARCH: minimum credits per course, or null.") Optional<Integer> minCredits,
		@JsonPropertyDescription("SEARCH: maximum credits per course, or null. For exactly 3 credits set both to 3.") Optional<Integer> maxCredits,
		@JsonPropertyDescription("SEARCH: lowest course number, or null. 300-level means 300 to 399.") Optional<Integer> minNumber,
		@JsonPropertyDescription("SEARCH: highest course number, or null.") Optional<Integer> maxNumber,
		@JsonPropertyDescription("SEARCH: days with no class. For 'only Tuesday and Thursday' list all the other days.") List<DayOfWeek> daysToAvoid,
		@JsonPropertyDescription("SEARCH: no class may start before this 24-hour HH:mm time, or null. Afternoon = 12:00.") Optional<String> earliestStart,
		@JsonPropertyDescription("SEARCH: every class must end by this 24-hour HH:mm time, or null. Morning = 12:00.") Optional<String> latestEnd,
		@JsonPropertyDescription("SEARCH: LECTURES_ONLY if the day or time wish is only about lectures; otherwise ALL_MEETINGS, which includes labs and recitations.")
		TimeScope timeScope,
		@JsonPropertyDescription("SEARCH: EASIEST, HARDEST or BEST_RATED if the student asks for it; otherwise COURSE_CODE.") Sort sort) {

	enum Kind { ANSWER, SEARCH, PLAN }

	enum TimeScope { ALL_MEETINGS, LECTURES_ONLY }

	enum Sort { COURSE_CODE, EASIEST, HARDEST, BEST_RATED }

	static ChatAnswer answer(String reply) {
		return of(Kind.ANSWER, reply, "");
	}

	static ChatAnswer plan(String request) {
		return of(Kind.PLAN, "", request);
	}

	private static ChatAnswer of(Kind kind, String reply, String planRequest) {
		return new ChatAnswer(kind, reply, planRequest, List.of(), List.of(), Optional.empty(), Optional.empty(), Optional.empty(),
				Optional.empty(), List.of(), Optional.empty(), Optional.empty(), TimeScope.ALL_MEETINGS, Sort.COURSE_CODE);
	}

}

package io.github.michael04.registration.course;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** How a student's search text matches a course, shared by course search and elective suggestions. */
public final class CourseQuery {

	/** A course code as a student might type it: "CSE 17", "cse017", "CSE-017". */
	private static final Pattern CODE = Pattern.compile("^([A-Za-z]{2,5})\\s*-?\\s*(\\d{1,4})$");

	/** {@link #rank}: the course doesn't match. */
	public static final int NO_MATCH = -1;

	private CourseQuery() {
	}

	/**
	 * How well a course matches text the student is still typing; lower is better. Spaces, hyphens, case and a number's leading zeros don't
	 * matter in a code.
	 * <ol start="0">
	 * <li>the whole code or title ("cse17", "calculus i"), or the course number alone ("109")</li>
	 * <li>the start of the code ("CS", "CSE 1")</li>
	 * <li>the start of the title, or of the course number alone ("10")</li>
	 * <li>every word starts a word of the code or title ("data str")</li>
	 * <li>every word appears somewhere in the code or title</li>
	 * </ol>
	 */
	public static int rank(CourseSummary course, String q) {
		String query = q == null ? "" : q.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
		String typed = query.replaceAll("[\\s-]", "");
		if (typed.isEmpty()) {
			return NO_MATCH;
		}
		String title = course.title().toLowerCase(Locale.ROOT);
		String code = course.courseId().toLowerCase(Locale.ROOT).replace("-", "");
		String digits = course.courseId().substring(subject(course.courseId()).length()).replace("-", "");
		String shortDigits = digits.replaceFirst("^0+(?=.)", "");
		String shortCode = subject(course.courseId()).toLowerCase(Locale.ROOT) + shortDigits;
		if (typed.equals(code) || typed.equals(shortCode) || query.equals(title) || typed.equals(digits) || typed.equals(shortDigits)) {
			return 0;
		}
		if (code.startsWith(typed) || shortCode.startsWith(typed)) {
			return 1;
		}
		if (title.startsWith(query) || digits.startsWith(typed) || shortDigits.startsWith(typed)) {
			return 2;
		}
		Matcher unfinished = CODE.matcher(query);
		if (unfinished.matches() && subject(course.courseId()).equalsIgnoreCase(unfinished.group(1))) {
			// "CSE 1" means numbers that start with 1, not every CSE number with a 1 in it.
			return NO_MATCH;
		}
		String text = course.courseId().toLowerCase(Locale.ROOT).replace('-', ' ') + " " + code + " " + shortCode + " " + title;
		String wordStarts = " " + text.replaceAll("[^\\p{L}\\p{N}]+", " ");
		boolean startsWords = true;
		for (String word : query.split(" ")) {
			if (!text.contains(word)) {
				return NO_MATCH;
			}
			startsWords &= wordStarts.contains(" " + word);
		}
		return startsWords ? 3 : 4;
	}

	/**
	 * Blank matches everything. A course code ("CSE 17", "cse017") matches by subject and number, ignoring
	 * leading zeros. Anything else matches when every word appears in the course ID or title.
	 */
	public static boolean matches(CourseSummary course, String q) {
		if (q == null || q.isBlank()) {
			return true;
		}
		String query = q.trim();
		Matcher code = CODE.matcher(query);
		if (code.matches()) {
			String number = number(course.courseId());
			return subject(course.courseId()).equalsIgnoreCase(code.group(1)) && !number.isEmpty()
					&& number.chars().allMatch(Character::isDigit)
					&& Integer.parseInt(number) == Integer.parseInt(code.group(2));
		}
		String haystack = (course.courseId() + " " + course.title()).toLowerCase(Locale.ROOT);
		for (String word : query.toLowerCase(Locale.ROOT).split("\\s+")) {
			if (!haystack.contains(word)) {
				return false;
			}
		}
		return true;
	}

	public static String subject(String courseId) {
		int dash = courseId.indexOf('-');
		return dash < 0 ? courseId : courseId.substring(0, dash);
	}

	/** The course number: "017" for CSE-017 and "398" for the special topic CSE-398-042 (the topic is part of the ID only). */
	public static String number(String courseId) {
		int dash = courseId.indexOf('-');
		if (dash < 0) {
			return "";
		}
		int topic = courseId.indexOf('-', dash + 1);
		return topic < 0 ? courseId.substring(dash + 1) : courseId.substring(dash + 1, topic);
	}

}

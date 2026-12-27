package io.github.michael04.registration.ai;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import io.github.michael04.registration.course.CatalogSection;
import io.github.michael04.registration.course.CourseSummary;

/**
 * Compares a chat reply with the catalog, because models do miscopy: a real reply said a class ends at 01:10 instead of
 * 10:10.
 *
 * <p>It checks clock times and course titles, line by line, against the courses named on that line (or anywhere in the
 * reply, for a line that names none). It can't judge other claims, such as days, ratings or advice.
 */
final class ChatReplyChecker {

	private static final Pattern CODE = Pattern.compile("\\b([A-Z]{2,4})[ -]?(\\d{1,3})\\b");

	private static final Pattern TIME = Pattern.compile("\\b(\\d{1,2}):(\\d{2})\\b");

	private final Map<String, Set<String>> times = new TreeMap<>();

	private final Map<String, Set<String>> titles = new TreeMap<>();

	ChatReplyChecker(List<CourseSummary> courses, List<CatalogSection> sections) {
		for (CourseSummary course : courses) {
			titles.computeIfAbsent(code(course.courseId()), k -> new HashSet<>()).add(course.title().toLowerCase(Locale.ROOT));
		}
		for (CatalogSection section : sections) {
			Set<String> known = times.computeIfAbsent(code(section.courseId()), k -> new HashSet<>());
			section.meetings().forEach(m -> {
				known.add(m.start().toString());
				known.add(m.end().toString());
			});
		}
	}

	/** Special topics share their number: CSE-398-042 is "CSE 398". */
	private static String code(String courseId) {
		String[] parts = courseId.split("-");
		return parts.length < 2 ? courseId : parts[0] + " " + parts[1];
	}

	/** True when every time and title in the reply agrees with the catalog. */
	boolean agrees(String reply, List<CourseChatRequest.Message> messages) {
		Set<String> mentioned = codes(reply);
		Set<String> typed = new HashSet<>();
		messages.stream().filter(m -> m.role() == CourseChatRequest.Role.USER).forEach(m -> typed.addAll(clock(m.text())));
		for (String line : reply.split("\n")) {
			Set<String> here = codes(line);
			Set<String> allowed = new HashSet<>(typed); // "you asked for nothing before 10:00"
			(here.isEmpty() ? mentioned : here).forEach(c -> allowed.addAll(times.getOrDefault(c, Set.of())));
			if (!allowed.containsAll(clock(line)) || !titlesMatch(line, here)) {
				return false;
			}
		}
		return true;
	}

	/** A catalog title on a line that names courses must belong to one of them. */
	private boolean titlesMatch(String line, Set<String> here) {
		if (here.isEmpty()) {
			return true;
		}
		String text = line.toLowerCase(Locale.ROOT);
		Set<String> own = new HashSet<>();
		here.forEach(c -> own.addAll(titles.getOrDefault(c, Set.of())));
		for (Set<String> courseTitles : titles.values()) {
			for (String title : courseTitles) {
				// A title inside a longer one that does belong here ("Computer Graphics" in "Advanced Computer Graphics") is fine.
				if (text.contains(title) && own.stream().noneMatch(o -> text.contains(o) && o.contains(title))) {
					return false;
				}
			}
		}
		return true;
	}

	private static Set<String> codes(String text) {
		Set<String> codes = new TreeSet<>();
		Matcher matcher = CODE.matcher(text);
		while (matcher.find()) {
			codes.add(matcher.group(1) + " " + "%03d".formatted(Integer.parseInt(matcher.group(2))));
		}
		return codes;
	}

	/** Times as 24-hour HH:mm; "1:35 PM" counts as 13:35. */
	private static Set<String> clock(String text) {
		Set<String> found = new HashSet<>();
		Matcher matcher = TIME.matcher(text);
		while (matcher.find()) {
			int hour = Integer.parseInt(matcher.group(1));
			String after = text.substring(matcher.end()).stripLeading().toLowerCase(Locale.ROOT);
			if (after.matches("(?s)p\\.?m.*") && hour < 12) {
				hour += 12;
			}
			found.add("%02d:%s".formatted(hour, matcher.group(2)));
		}
		return found;
	}

}

package io.github.michael04.registration.ai;

import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

import io.github.michael04.registration.common.preferences.TimeBlock;
import io.github.michael04.registration.course.CatalogSection;
import io.github.michael04.registration.course.CourseQuery;
import io.github.michael04.registration.course.CourseSummary;
import io.github.michael04.registration.course.PredictedRating;

/**
 * Runs the search a student asked for in the chat, and writes the result. No AI: every course that fits is counted, the
 * order is computed, and all facts come from the catalog.
 *
 * <p>The first line names the filters that were really applied. If the model misread the question, or gave a value that
 * can't be used, the student can see it there.
 */
final class CourseChatSearch {

	static final int MAX_SHOWN = 8;

	private static final LocalTime DAY_END = LocalTime.of(23, 59);

	private record Match(CourseSummary course, PredictedRating rating, String times, int points) {
	}

	private CourseChatSearch() {
	}

	static String run(ChatAnswer query, List<CourseSummary> courses, List<CatalogSection> sections, Map<String, PredictedRating> ratings) {
		List<String> filters = new ArrayList<>();
		List<TimeBlock> blocked = new ArrayList<>();
		boolean lecturesOnly = query.timeScope() == ChatAnswer.TimeScope.LECTURES_ONLY;
		String classes = lecturesOnly ? "lectures" : "classes, labs included,";

		List<String> subjects = clean(query.subjects()).stream().map(s -> s.toUpperCase(Locale.ROOT)).distinct().toList();
		if (!subjects.isEmpty()) {
			filters.add(String.join(" or ", subjects));
		}
		List<String> keywords = CourseInterestSearch.clean(query.keywords());
		if (!keywords.isEmpty()) {
			filters.add("title about " + String.join(" / ", keywords));
		}
		Integer minCredits = value(query.minCredits()), maxCredits = value(query.maxCredits());
		range(minCredits, maxCredits, " credits").ifPresent(filters::add);
		Integer minNumber = value(query.minNumber()), maxNumber = value(query.maxNumber());
		range(minNumber, maxNumber, "").ifPresent(r -> filters.add("course numbers " + r));

		if (query.daysToAvoid() != null && !query.daysToAvoid().isEmpty()) {
			List<DayOfWeek> days = List.copyOf(EnumSet.copyOf(query.daysToAvoid()));
			blocked.add(new TimeBlock(days, LocalTime.MIN, DAY_END));
			filters.add("no " + classes + " on " + days.stream().map(CourseChatSearch::name).collect(Collectors.joining(", ")));
		}
		time(query.earliestStart()).filter(t -> t.isAfter(LocalTime.MIN)).ifPresent(t -> {
			blocked.add(new TimeBlock(List.of(DayOfWeek.values()), LocalTime.MIN, t));
			filters.add("no " + classes + " before " + t);
		});
		time(query.latestEnd()).filter(t -> t.isBefore(DAY_END)).ifPresent(t -> {
			blocked.add(new TimeBlock(List.of(DayOfWeek.values()), t, DAY_END));
			filters.add("no " + classes + " after " + t);
		});

		Map<String, List<CatalogSection>> byCourse = sections.stream()
			.filter(s -> !lecturesOnly || s.lectureLink() == null)
			.collect(Collectors.groupingBy(CatalogSection::courseId));
		List<Match> matches = new ArrayList<>();
		for (CourseSummary course : courses) {
			int number = Integer.parseInt("0" + CourseQuery.number(course.courseId()).replaceAll("\\D", ""));
			String head = (course.courseId() + " " + course.title()).toLowerCase(Locale.ROOT);
			int points = keywords.stream().mapToInt(k -> CourseInterestSearch.titlePoints(head, k)).sum();
			if (!subjects.isEmpty() && !subjects.contains(CourseQuery.subject(course.courseId()))
					|| !keywords.isEmpty() && points == 0
					|| !within(course.credits(), minCredits, maxCredits) || !within(number, minNumber, maxNumber)) {
				continue;
			}
			// One lecture, with one of each required lab or recitation unless only lectures matter, that fits every time filter.
			var fit = CourseInterestSearch.firstFittingCombination(byCourse.getOrDefault(course.courseId(), List.of()), blocked);
			if (!blocked.isEmpty() && fit.isEmpty()) {
				continue;
			}
			matches.add(new Match(course, ratings.get(course.courseId()), fit.map(CourseInterestSearch::describe).orElse("no open times listed"), points));
		}
		matches.sort(order(query.sort()));
		return write(query.sort(), filters, matches);
	}

	private static String write(ChatAnswer.Sort sort, List<String> filters, List<Match> matches) {
		String what = filters.isEmpty() ? "all courses" : String.join("; ", filters);
		if (matches.isEmpty()) {
			return "No course in Syllo's data fits this search: " + what + ". Try dropping one of these. Syllo doesn't have every Lehigh course yet.";
		}
		var text = new StringBuilder("Found ").append(matches.size()).append(matches.size() == 1 ? " course" : " courses")
			.append(" in Syllo's data for: ").append(what).append('.');
		String order = switch (sort == null ? ChatAnswer.Sort.COURSE_CODE : sort) {
			case EASIEST -> " Easiest first, by predicted difficulty.";
			case HARDEST -> " Hardest first, by predicted difficulty.";
			case BEST_RATED -> " Best first, by predicted quality.";
			case COURSE_CODE -> "";
		};
		text.append(order);
		long unrated = matches.stream().filter(m -> m.rating() == null).count();
		if (!order.isEmpty() && unrated > 0) {
			text.append(" (").append(unrated).append(" without a prediction ").append(unrated == 1 ? "is" : "are").append(" last.)");
		}
		if (matches.size() > MAX_SHOWN) {
			text.append(" Here are the first ").append(MAX_SHOWN).append(':');
		}
		text.append("\n");
		for (Match match : matches.stream().limit(MAX_SHOWN).toList()) {
			text.append("\n• ").append(match.course().courseId().replaceFirst("-", " ")).append(' ').append(match.course().title())
				.append(" (").append(match.course().credits()).append(match.course().credits() == 1 ? " credit" : " credits");
			if (match.rating() != null) {
				text.append(", difficulty ").append(CourseChatService.tenPoint(match.rating().difficulty())).append("/10, quality ")
					.append(match.rating().quality()).append("/5");
			}
			text.append("): ").append(match.times());
		}
		return text.toString();
	}

	private static Comparator<Match> order(ChatAnswer.Sort sort) {
		Comparator<Match> byCode = Comparator.comparing(m -> m.course().courseId());
		return switch (sort == null ? ChatAnswer.Sort.COURSE_CODE : sort) {
			case EASIEST -> rated(PredictedRating::difficulty, Comparator.naturalOrder()).thenComparing(byCode);
			case HARDEST -> rated(PredictedRating::difficulty, Comparator.reverseOrder()).thenComparing(byCode);
			case BEST_RATED -> rated(PredictedRating::quality, Comparator.reverseOrder()).thenComparing(byCode);
			case COURSE_CODE -> Comparator.comparingInt(Match::points).reversed().thenComparing(byCode);
		};
	}

	private static Comparator<Match> rated(Function<PredictedRating, BigDecimal> value, Comparator<BigDecimal> direction) {
		return Comparator.comparing(m -> m.rating() == null ? null : value.apply(m.rating()), Comparator.nullsLast(direction));
	}

	private static boolean within(int value, Integer min, Integer max) {
		return (min == null || value >= min) && (max == null || value <= max);
	}

	private static Optional<String> range(Integer min, Integer max, String unit) {
		if (min == null && max == null) {
			return Optional.empty();
		}
		if (min == null) {
			return Optional.of("at most " + max + unit);
		}
		if (max == null) {
			return Optional.of("at least " + min + unit);
		}
		return Optional.of(min.equals(max) ? min + unit : min + " to " + max + unit);
	}

	private static Optional<LocalTime> time(Optional<String> text) {
		try {
			return Optional.ofNullable(value(text)).map(LocalTime::parse);
		}
		catch (DateTimeParseException ex) {
			return Optional.empty();
		}
	}

	private static <T> T value(Optional<T> optional) {
		return optional == null ? null : optional.orElse(null);
	}

	private static List<String> clean(List<String> values) {
		return values == null ? List.of() : values.stream().filter(v -> v != null && !v.isBlank()).map(String::trim).toList();
	}

	private static String name(DayOfWeek day) {
		return day.name().charAt(0) + day.name().substring(1).toLowerCase(Locale.ROOT);
	}

}

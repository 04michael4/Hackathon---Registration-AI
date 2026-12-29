package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * A {@link CatalogDao} that loads a whole term once and answers from memory until the {@link TtlCache} expires. Loading every course costs
 * about as much as loading one.
 *
 * <p>Results are the same as the delegate's, in the same order. An ID or CRN outside the loaded term goes to the delegate unchanged.
 */
final class CachingCatalogDao implements CatalogDao {

	private final CatalogDao delegate;

	private final TtlCache<String, Boolean> termExists;

	private final TtlCache<String, List<CourseRow>> courses;

	private final TtlCache<String, TermSections> sections;

	CachingCatalogDao(CatalogDao delegate, Duration ttl) {
		this.delegate = delegate;
		this.termExists = new TtlCache<>(ttl);
		this.courses = new TtlCache<>(ttl);
		this.sections = new TtlCache<>(ttl);
	}

	@Override
	public boolean termHasCourses(String bannerTerm) {
		return termExists.get(bannerTerm, () -> delegate.termHasCourses(bannerTerm));
	}

	@Override
	public List<CourseRow> courses(String bannerTerm) {
		return courses.get(bannerTerm, () -> List.copyOf(delegate.courses(bannerTerm)));
	}

	@Override
	public Optional<CourseRow> course(String bannerTerm, String courseId) {
		return courses(bannerTerm).stream().filter(c -> c.courseId().equals(courseId)).findFirst();
	}

	@Override
	public List<SectionRow> sections(String bannerTerm, List<String> courseIds) {
		TermSections term = term(bannerTerm);
		if (!term.courseIds().containsAll(courseIds)) {
			return delegate.sections(bannerTerm, courseIds);
		}
		Set<String> wanted = new HashSet<>(courseIds);
		return term.sections().stream().filter(s -> wanted.contains(s.courseId())).toList();
	}

	@Override
	public List<MeetingRow> meetings(String bannerTerm, List<String> crns) {
		TermSections term = term(bannerTerm);
		if (!term.crns().containsAll(crns)) {
			return delegate.meetings(bannerTerm, crns);
		}
		Set<String> wanted = new HashSet<>(crns);
		return term.meetings().stream().filter(m -> wanted.contains(m.crn())).toList();
	}

	private TermSections term(String bannerTerm) {
		return sections.get(bannerTerm, () -> {
			List<String> ids = courses(bannerTerm).stream().map(CourseRow::courseId).toList();
			List<SectionRow> rows = ids.isEmpty() ? List.of() : List.copyOf(delegate.sections(bannerTerm, ids));
			Set<String> crns = rows.stream().map(SectionRow::crn).filter(crn -> crn != null).collect(Collectors.toSet());
			List<MeetingRow> meetings = crns.isEmpty() ? List.of()
					: List.copyOf(delegate.meetings(bannerTerm, crns.stream().sorted().toList()));
			return new TermSections(Set.copyOf(ids), rows, crns, meetings);
		});
	}

	private record TermSections(Set<String> courseIds, List<SectionRow> sections, Set<String> crns, List<MeetingRow> meetings) {
	}

}

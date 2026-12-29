package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Supplier;

import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

import io.github.michael04.registration.course.CourseMetadataCatalog;
import io.github.michael04.registration.course.CourseResponses;

/** Reads display fields from the same authoritative Data tables using the existing read-only pool. A term is loaded once and cached. */
final class JdbcCourseMetadataCatalog implements CourseMetadataCatalog {

	private final JdbcClient jdbc;
	private final TermMapping mapping;
	private final TtlCache<String, List<CourseResponses.TermResponse>> termList;
	private final TtlCache<String, Map<String, Detail>> detailsByTerm;

	JdbcCourseMetadataCatalog(JdbcClient jdbc, TermMapping mapping, Duration cacheTtl) {
		this.jdbc = jdbc;
		this.mapping = mapping;
		this.termList = new TtlCache<>(cacheTtl);
		this.detailsByTerm = new TtlCache<>(cacheTtl);
	}

	@Override
	public List<CourseResponses.TermResponse> terms() {
		return termList.get("terms", this::loadTerms);
	}

	private List<CourseResponses.TermResponse> loadTerms() {
		return guarded(() -> {
			Map<String, String> apiByBanner = new TreeMap<>();
			mapping.apiTerms().forEach(api -> apiByBanner.put(mapping.banner(api).orElseThrow(), api));
			return jdbc.sql("""
				SELECT t.term_code, t.name, (a.captured_at AT TIME ZONE 'America/New_York')::date snapshot_date
				FROM cse007_snapshot.term t LEFT JOIN cse007_snapshot.source_asset a ON a.source_id = t.source_id
				ORDER BY t.term_code
				""")
				.query((rs, row) -> new CourseResponses.TermResponse(apiByBanner.get(rs.getString("term_code")),
					rs.getString("name"), rs.getObject("snapshot_date", LocalDate.class)))
				.list().stream().filter(term -> term.term() != null)
				.sorted(java.util.Comparator.comparing(CourseResponses.TermResponse::term)).toList();
		});
	}

	@Override
	public Detail detail(String term, String courseId) {
		var banner = mapping.banner(term);
		if (banner.isEmpty()) return new Detail(null, Map.of());
		return detailsByTerm.get(banner.get(), () -> loadDetails(banner.get())).getOrDefault(courseId, new Detail(null, Map.of()));
	}

	private Map<String, Detail> loadDetails(String banner) {
		return guarded(() -> {
			Map<String, String> descriptions = new HashMap<>();
			jdbc.sql("""
				SELECT c.code, c.description FROM cse007_snapshot.course c
				WHERE c.description IS NOT NULL AND EXISTS (SELECT 1 FROM cse007_snapshot.section s
				JOIN cse007_snapshot.term t ON t.term_id = s.term_id
				WHERE s.course_id = c.course_id AND t.term_code = ?)
				""").param(banner).query((rs, row) -> descriptions.putIfAbsent(rs.getString("code"), rs.getString("description"))).list();
			Map<String, Map<String, List<String>>> instructors = new HashMap<>();
			jdbc.sql("""
				SELECT c.code, s.crn, s.instructor FROM cse007_snapshot.section s
				JOIN cse007_snapshot.course c ON c.course_id = s.course_id
				JOIN cse007_snapshot.term t ON t.term_id = s.term_id
				WHERE t.term_code = ? ORDER BY c.code, s.crn
				""").param(banner).query((rs, row) -> {
					String instructor = rs.getString("instructor");
					return instructors.computeIfAbsent(rs.getString("code"), code -> new HashMap<>()).put(rs.getString("crn"),
						instructor == null || instructor.isBlank() ? List.of() : List.of(instructor));
				}).list();
			Map<String, Detail> details = new HashMap<>();
			instructors.forEach((code, byCrn) -> details.put(code, new Detail(descriptions.get(code), Map.copyOf(byCrn))));
			return Map.copyOf(details);
		});
	}

	private static <T> T guarded(Supplier<T> query) {
		try { return query.get(); }
		catch (DataAccessException ex) { throw new CatalogUnavailableException(); }
	}
}

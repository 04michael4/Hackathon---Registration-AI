package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

import io.github.michael04.registration.course.ConditionCatalog;
import io.github.michael04.registration.course.CourseCondition;

/**
 * Reads {@code catalog_serving.course_condition}. Only that schema has conditions: for {@code catalog_api} and {@code catalog_live} this
 * returns an empty list without touching the database. A term's conditions are loaded together and cached.
 */
final class JdbcConditionCatalog implements ConditionCatalog {

	static final String SERVING_SCHEMA = "catalog_serving";

	static final String CONDITIONS = "SELECT course_id, code, message, evidence_level, outcome FROM catalog_serving.course_condition "
			+ "WHERE term_code = ? ORDER BY course_id, seq, message";

	/**
	 * The college, major and level rules that shut students OUT. The view words every one of them as "Open to ... only", which turns these
	 * around (Spring 2027: MATH 076 and WRT 002 are closed to Business), so their sentence is corrected here until the view is.
	 */
	static final String EXCLUSIONS = "SELECT offering_id, rule_kind FROM catalog_research.eligibility_rule "
			+ "WHERE term_code = ? AND polarity = 'CANNOT' AND rule_kind IN ('COLLEGE', 'MAJOR', 'LEVEL')";

	private static final Logger log = LoggerFactory.getLogger(JdbcConditionCatalog.class);

	private final JdbcClient jdbc;

	private final TermMapping mapping;

	private final boolean enabled;

	private final TtlCache<String, Map<String, List<CourseCondition>>> byTerm;

	JdbcConditionCatalog(JdbcClient jdbc, TermMapping mapping, String schema, Duration cacheTtl) {
		this.jdbc = jdbc;
		this.mapping = mapping;
		this.enabled = SERVING_SCHEMA.equals(schema);
		this.byTerm = new TtlCache<>(cacheTtl);
	}

	@Override
	public List<CourseCondition> conditionsFor(String term, String courseId) {
		if (!enabled) {
			return List.of();
		}
		var banner = mapping.banner(term);
		if (banner.isEmpty() || courseId == null || courseId.isBlank()) {
			return List.of();
		}
		try {
			return byTerm.get(banner.get(), () -> load(banner.get())).getOrDefault(courseId.trim(), List.of());
		}
		catch (DataAccessException ex) {
			throw new CatalogUnavailableException();
		}
	}

	private Map<String, List<CourseCondition>> load(String banner) {
		Set<String> exclusions = exclusions(banner);
		Map<String, List<CourseCondition>> out = new HashMap<>();
		jdbc.sql(CONDITIONS).param(banner).query((rs, row) -> out.computeIfAbsent(rs.getString("course_id"), id -> new ArrayList<>())
			.add(new CourseCondition(rs.getString("code"),
					message(rs.getString("course_id"), rs.getString("code"), rs.getString("message"), exclusions), rs.getString("evidence_level"), rs.getString("outcome"))))
			.list();
		out.replaceAll((id, list) -> List.copyOf(list));
		return Map.copyOf(out);
	}

	/** "course code" keys of the rules that exclude, or {@code null} when that cannot be read. */
	private Set<String> exclusions(String banner) {
		try {
			return new HashSet<>(jdbc.sql(EXCLUSIONS).param(banner).query((rs, row) -> rs.getString("offering_id") + " " + rs.getString("rule_kind")).list());
		}
		catch (DataAccessException ex) {
			log.warn("Restriction direction unavailable ({})", ex.getClass().getSimpleName());
			return null;
		}
	}

	static String message(String courseId, String code, String message, Set<String> exclusions) {
		if (!Set.of("COLLEGE", "MAJOR", "LEVEL").contains(code) || !message.startsWith("Open to ")) {
			return message;
		}
		if (exclusions == null) {
			return "Restricted by " + code.toLowerCase(Locale.ROOT) + ". See Banner for who can register.";
		}
		return exclusions.contains(courseId + " " + code) ? "Not open" + message.substring("Open".length()).replaceFirst(" only( \\(Banner codes\\))?:", "$1:") : message;
	}

}

package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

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
		Map<String, List<CourseCondition>> out = new HashMap<>();
		jdbc.sql(CONDITIONS).param(banner).query((rs, row) -> out.computeIfAbsent(rs.getString("course_id"), id -> new ArrayList<>())
			.add(new CourseCondition(rs.getString("code"), rs.getString("message"), rs.getString("evidence_level"), rs.getString("outcome"))))
			.list();
		out.replaceAll((id, list) -> List.copyOf(list));
		return Map.copyOf(out);
	}

}

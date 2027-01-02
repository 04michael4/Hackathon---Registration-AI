package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

import io.github.michael04.registration.course.CourseRequirements;
import io.github.michael04.registration.course.PrerequisiteRule;
import io.github.michael04.registration.course.RequirementCatalog;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads the requirement tables behind {@code catalog_serving.course_condition}, which only carries a sentence: the AND/OR structure, the
 * "none listed" statuses and the reported cross-listings. They live in {@code catalog_research}, which the read-only role can already
 * SELECT; the queries are limited to served courses. Supplementary, so a failure is logged and the course is still shown.
 */
final class JdbcRequirementCatalog implements RequirementCatalog {

	private static final Logger log = LoggerFactory.getLogger(JdbcRequirementCatalog.class);

	static final String STATUSES = "SELECT offering_id, requirement_type, status FROM catalog_research.requirement_status "
			+ "JOIN catalog_serving.served_offering USING (term_code, offering_id) WHERE term_code = ?";

	static final String RULES = "SELECT offering_id, expression::text AS expression, source_text FROM catalog_research.eligibility_rule "
			+ "JOIN catalog_serving.served_offering USING (term_code, offering_id) WHERE term_code = ? AND rule_kind = 'PREREQUISITE' "
			+ "ORDER BY offering_id, rule_id";

	static final String TITLES = "SELECT course_id, title FROM catalog_research.catalog_course WHERE title IS NOT NULL "
			+ "UNION ALL SELECT course_id, title FROM catalog_serving.course_offering WHERE term_code = ?";

	static final String CROSS_LISTINGS = "SELECT offering_id, alias_subject, alias_number, alias_status FROM catalog_research.course_alias "
			+ "JOIN catalog_serving.served_offering USING (term_code, offering_id) WHERE term_code = ? ORDER BY offering_id, alias_subject, alias_number";

	/** The column titles Banner prints above its prerequisite table. Text without them is a team summary, not Banner's wording. */
	private static final String BANNER_HEADER = "Catalog Prerequisites And/Or Test Score Subject Course Number Level Grade";

	private static final Set<String> STATUS_VALUES = Set.of("RULE_DEFINED", "TEXT_ONLY", "NONE_LISTED", "USER_CONFIRMED_NONE");

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private final JdbcClient jdbc;

	private final TermMapping mapping;

	private final boolean enabled;

	private final TtlCache<String, Map<String, CourseRequirements>> byTerm;

	JdbcRequirementCatalog(JdbcClient jdbc, TermMapping mapping, String schema, Duration cacheTtl) {
		this.jdbc = jdbc;
		this.mapping = mapping;
		this.enabled = JdbcConditionCatalog.SERVING_SCHEMA.equals(schema);
		this.byTerm = new TtlCache<>(cacheTtl);
	}

	@Override
	public Optional<CourseRequirements> requirementsFor(String term, String courseId) {
		var banner = mapping.banner(term);
		if (!enabled || banner.isEmpty() || courseId == null || courseId.isBlank()) {
			return Optional.empty();
		}
		try {
			return Optional.ofNullable(byTerm.get(banner.get(), () -> load(banner.get())).get(courseId.trim()));
		}
		catch (DataAccessException ex) {
			log.warn("Structured requirements unavailable ({})", ex.getClass().getSimpleName());
			return Optional.empty();
		}
	}

	private Map<String, CourseRequirements> load(String banner) {
		Map<String, Map<String, String>> statuses = new HashMap<>();
		jdbc.sql(STATUSES).param(banner).query((rs, row) -> {
			String status = rs.getString("status");
			return STATUS_VALUES.contains(status) ? statuses.computeIfAbsent(rs.getString("offering_id"), id -> new HashMap<>())
				.put(rs.getString("requirement_type"), status) : null;
		}).list();
		Map<String, String> titles = new HashMap<>();
		jdbc.sql(TITLES).param(banner).query((rs, row) -> titles.put(rs.getString("course_id"), rs.getString("title"))).list();
		record Stored(String expression, String sourceText) {
		}
		Map<String, List<Stored>> rules = new HashMap<>();
		jdbc.sql(RULES).param(banner).query((rs, row) -> rules.computeIfAbsent(rs.getString("offering_id"), id -> new ArrayList<>())
			.add(new Stored(rs.getString("expression"), rs.getString("source_text")))).list();
		Map<String, List<CourseRequirements.CrossListing>> listings = new HashMap<>();
		jdbc.sql(CROSS_LISTINGS).param(banner).query((rs, row) -> listings.computeIfAbsent(rs.getString("offering_id"), id -> new ArrayList<>())
			.add(new CourseRequirements.CrossListing(rs.getString("alias_subject") + "-" + rs.getString("alias_number"),
					!rs.getString("alias_status").contains("UNVERIFIED")))).list();
		Map<String, CourseRequirements> out = new HashMap<>();
		statuses.forEach((id, status) -> {
			// More than one rule would need a stated relationship between them; the sentence in the conditions covers that case.
			List<Stored> stored = rules.getOrDefault(id, List.of());
			Stored only = stored.size() == 1 ? stored.getFirst() : new Stored(null, null);
			out.put(id, new CourseRequirements(status.get("PREREQUISITE"), rule(only.expression(), titles), bannerWording(only.sourceText()),
					status.get("COREQUISITE"), status.get("ENROLLMENT_RESTRICTION"), listings.get(id)));
		});
		return Map.copyOf(out);
	}

	/** The stored rule, or {@code null} unless every part of it is understood: a rule shown with a part missing would be wrong. */
	static PrerequisiteRule rule(String expression, Map<String, String> titles) {
		if (expression == null) {
			return null;
		}
		try {
			return node(JSON.readTree(expression), titles);
		}
		catch (JacksonException | IllegalArgumentException ex) {
			log.warn("A stored prerequisite rule was not understood; its sentence is shown instead");
			return null;
		}
	}

	private static PrerequisiteRule node(JsonNode node, Map<String, String> titles) {
		if (node.path("course").isString()) {
			if (!Set.of("course", "concurrent").containsAll(node.propertyNames())) {
				throw new IllegalArgumentException("unknown course property");
			}
			String id = node.get("course").stringValue();
			return PrerequisiteRule.course(id, titles.get(id), node.path("concurrent").asBoolean(false));
		}
		String op = node.path("op").isString() ? node.get("op").stringValue() : "";
		if (!Set.of("AND", "OR").contains(op) || !node.path("args").isArray() || node.get("args").isEmpty() || node.size() != 2) {
			throw new IllegalArgumentException("unknown rule node");
		}
		List<PrerequisiteRule> args = new ArrayList<>();
		node.get("args").forEach(arg -> args.add(node(arg, titles)));
		return PrerequisiteRule.group(op, args);
	}

	static String bannerWording(String sourceText) {
		if (sourceText == null || !sourceText.startsWith(BANNER_HEADER)) {
			return null;
		}
		String text = sourceText.substring(BANNER_HEADER.length()).strip();
		return text.isEmpty() ? null : text;
	}

}

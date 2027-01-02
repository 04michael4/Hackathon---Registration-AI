package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

import io.github.michael04.registration.course.InstructorRating;
import io.github.michael04.registration.course.ObservedRating;
import io.github.michael04.registration.course.PredictedRating;
import io.github.michael04.registration.course.RatingCatalog;
import io.github.michael04.registration.course.YearRating;

/**
 * Reads {@code catalog_serving.course_rating} and {@code catalog_serving.section_instructor}, plus the yearly history in
 * {@code professor_ratings.instructor_year_rating} (see {@link #YEARLY_HISTORY}). Only the serving schema has ratings: for the others
 * every method returns an empty result without touching the database. If the views cannot be read (for example ratings are not installed)
 * the result is empty too, because ratings are supplementary and must never take the course endpoints down. Loaded data is cached; a failure
 * is not.
 */
final class JdbcRatingCatalog implements RatingCatalog {

	private static final Logger log = LoggerFactory.getLogger(JdbcRatingCatalog.class);

	static final String COURSE_RATINGS = "SELECT course_id, pred_quality, pred_difficulty, confidence, sections_predicted, sections "
			+ "FROM catalog_serving.course_rating WHERE term_code = ?";

	static final String INSTRUCTORS = "SELECT course_id, crn, instructor_name, pred_quality, pred_difficulty, confidence, rating_count, course_specific "
			+ "FROM catalog_serving.section_instructor WHERE term_code = ? ORDER BY course_id, crn, instructor_name";

	/**
	 * The one read outside catalog_serving: professor_ratings' yearly trend view, which the read-only role can already SELECT. Joined on the
	 * Banner name that catalog_serving.section_instructor returns. A catalog_serving view over it would keep the single-schema rule.
	 */
	static final String YEARLY_HISTORY = "SELECT banner_name, term_year, avg_quality, avg_difficulty, num_ratings, sample_note "
			+ "FROM professor_ratings.instructor_year_rating WHERE banner_name = ANY(?) ORDER BY banner_name, term_year";

	/**
	 * The fetched Rate My Professors aggregates, also outside catalog_serving and already readable. Both views show a profile only for a match
	 * that was confirmed by a person or accepted on an exact, unique name at Lehigh (ADR-0006), so an unsure match never reaches the app.
	 */
	static final String OBSERVED = "SELECT o.banner_name, o.rmp_url, o.rmp_avg_rating, o.rmp_avg_difficulty, o.rmp_would_take_again_pct, "
			+ "o.rmp_num_ratings, o.rmp_match_status, r.rmp_department, r.sample_note, r.fetched_at "
			+ "FROM professor_ratings.professor_overview o JOIN professor_ratings.instructor_rating r ON r.instructor_id = o.instructor_id "
			+ "WHERE o.rmp_url IS NOT NULL AND o.banner_name = ANY(?) ORDER BY o.banner_name";

	private static final int MAX_HISTORY_NAMES = 100;

	private final JdbcClient jdbc;

	private final TermMapping mapping;

	private final boolean enabled;

	private final TtlCache<String, Map<String, PredictedRating>> ratingsByTerm;

	private final TtlCache<String, Map<String, Map<String, List<InstructorRating>>>> instructorsByTerm;

	private final TtlCache<List<String>, Map<String, List<YearRating>>> historyByNames;

	private final TtlCache<List<String>, Map<String, ObservedRating>> observedByNames;

	JdbcRatingCatalog(JdbcClient jdbc, TermMapping mapping, String schema, Duration cacheTtl) {
		this.jdbc = jdbc;
		this.mapping = mapping;
		this.enabled = JdbcConditionCatalog.SERVING_SCHEMA.equals(schema);
		this.ratingsByTerm = new TtlCache<>(cacheTtl);
		this.instructorsByTerm = new TtlCache<>(cacheTtl);
		this.historyByNames = new TtlCache<>(cacheTtl);
		this.observedByNames = new TtlCache<>(cacheTtl);
	}

	@Override
	public Map<String, PredictedRating> courseRatings(String term, List<String> courseIds) {
		var banner = mapping.banner(term);
		if (!enabled || banner.isEmpty() || courseIds == null || courseIds.isEmpty()) {
			return Map.of();
		}
		try {
			Map<String, PredictedRating> all = ratingsByTerm.get(banner.get(), () -> loadRatings(banner.get()));
			Map<String, PredictedRating> out = new HashMap<>();
			for (String id : courseIds) {
				if (id != null && all.containsKey(id)) {
					out.put(id, all.get(id));
				}
			}
			return Map.copyOf(out);
		}
		catch (DataAccessException ex) {
			log.warn("Predicted ratings unavailable ({})", ex.getClass().getSimpleName());
			return Map.of();
		}
	}

	@Override
	public Map<String, List<InstructorRating>> instructorsByCrn(String term, String courseId) {
		var banner = mapping.banner(term);
		if (!enabled || banner.isEmpty() || courseId == null || courseId.isBlank()) {
			return Map.of();
		}
		try {
			return instructorsByTerm.get(banner.get(), () -> loadInstructors(banner.get())).getOrDefault(courseId.trim(), Map.of());
		}
		catch (DataAccessException ex) {
			log.warn("Instructors unavailable ({})", ex.getClass().getSimpleName());
			return Map.of();
		}
	}

	@Override
	public Map<String, List<YearRating>> yearlyHistory(List<String> instructorNames) {
		List<String> names = usable(instructorNames);
		if (!enabled || names.isEmpty()) {
			return Map.of();
		}
		try {
			return historyByNames.get(names, () -> loadHistory(names));
		}
		catch (DataAccessException ex) {
			log.warn("Rating history unavailable ({})", ex.getClass().getSimpleName());
			return Map.of();
		}
	}

	@Override
	public Map<String, ObservedRating> observedRatings(List<String> instructorNames) {
		List<String> names = usable(instructorNames);
		if (!enabled || names.isEmpty()) {
			return Map.of();
		}
		try {
			return observedByNames.get(names, () -> loadObserved(names));
		}
		catch (DataAccessException ex) {
			log.warn("Observed ratings unavailable ({})", ex.getClass().getSimpleName());
			return Map.of();
		}
	}

	private static List<String> usable(List<String> names) {
		return names == null ? List.of() : names.stream().filter(n -> n != null && !n.isBlank()).distinct().limit(MAX_HISTORY_NAMES).toList();
	}

	private Map<String, ObservedRating> loadObserved(List<String> names) {
		Map<String, ObservedRating> out = new TreeMap<>();
		jdbc.sql(OBSERVED).param(names.toArray(String[]::new)).query((rs, row) -> out.put(rs.getString("banner_name"),
				new ObservedRating(rs.getString("banner_name"), rs.getBigDecimal("rmp_avg_rating"), rs.getBigDecimal("rmp_avg_difficulty"),
						rs.getBigDecimal("rmp_would_take_again_pct"), rs.getInt("rmp_num_ratings"), "LOW_SAMPLE".equals(rs.getString("sample_note")),
						rs.getString("rmp_url"), rs.getString("rmp_department"), "CONFIRMED".equals(rs.getString("rmp_match_status")),
						rs.getTimestamp("fetched_at") == null ? null : rs.getTimestamp("fetched_at").toInstant()))).list();
		return Map.copyOf(out);
	}

	private Map<String, PredictedRating> loadRatings(String banner) {
		Map<String, PredictedRating> out = new TreeMap<>();
		jdbc.sql(COURSE_RATINGS).param(banner)
			.query((rs, row) -> out.put(rs.getString("course_id"),
					new PredictedRating(rs.getBigDecimal("pred_quality"), rs.getBigDecimal("pred_difficulty"), rs.getString("confidence"),
							"PREDICTED", rs.getInt("sections_predicted"), rs.getInt("sections"))))
			.list();
		return Map.copyOf(out);
	}

	/** Course ID, then CRN, then the instructors ordered by name. */
	private Map<String, Map<String, List<InstructorRating>>> loadInstructors(String banner) {
		Map<String, Map<String, List<InstructorRating>>> out = new HashMap<>();
		jdbc.sql(INSTRUCTORS).param(banner).query((rs, row) -> {
			Object count = rs.getObject("rating_count");
			return out.computeIfAbsent(rs.getString("course_id"), id -> new HashMap<>())
				.computeIfAbsent(rs.getString("crn"), crn -> new ArrayList<>())
				.add(new InstructorRating(rs.getString("instructor_name"), rs.getBigDecimal("pred_quality"), rs.getBigDecimal("pred_difficulty"),
						rs.getString("confidence"), count == null ? null : ((Number) count).intValue(), rs.getBoolean("course_specific")));
		}).list();
		out.values().forEach(byCrn -> byCrn.replaceAll((crn, list) -> List.copyOf(list)));
		out.replaceAll((id, byCrn) -> Map.copyOf(byCrn));
		return Map.copyOf(out);
	}

	private Map<String, List<YearRating>> loadHistory(List<String> names) {
		Map<String, List<YearRating>> out = new TreeMap<>();
		jdbc.sql(YEARLY_HISTORY).param(names.toArray(String[]::new)).query((rs, row) -> out
			.computeIfAbsent(rs.getString("banner_name"), name -> new ArrayList<>())
			.add(new YearRating(rs.getInt("term_year"), rs.getBigDecimal("avg_quality"), rs.getBigDecimal("avg_difficulty"),
					rs.getInt("num_ratings"), "LOW_SAMPLE".equals(rs.getString("sample_note"))))).list();
		out.replaceAll((name, years) -> List.copyOf(years));
		return Map.copyOf(out);
	}

}

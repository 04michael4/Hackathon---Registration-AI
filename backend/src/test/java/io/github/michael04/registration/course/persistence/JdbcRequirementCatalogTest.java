package io.github.michael04.registration.course.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import io.github.michael04.registration.course.PrerequisiteRule;

/** AND/OR structure survives reading, and a rule that is not fully understood is never shown in part. */
class JdbcRequirementCatalogTest {

	private static final TermMapping TERMS = TermMapping.of(Map.of("2027-SPRING", "202710"));

	@Test
	void keepsNestedAndOrGroupsTitlesAndConcurrency() {
		PrerequisiteRule rule = JdbcRequirementCatalog.rule("""
				{"op":"AND","args":[{"op":"OR","args":[{"course":"MATH-022"},{"course":"MATH-052"}]},{"course":"CSE-017","concurrent":true}]}""",
				Map.of("CSE-017", "Programming and Data Structures"));
		assertThat(rule).isEqualTo(PrerequisiteRule.group("AND", List.of(
				PrerequisiteRule.group("OR", List.of(PrerequisiteRule.course("MATH-022", null, false), PrerequisiteRule.course("MATH-052", null, false))),
				PrerequisiteRule.course("CSE-017", "Programming and Data Structures", true))));
	}

	@Test
	void aRuleWithAnyUnknownPartIsNotShownAtAll() {
		for (String expression : new String[] { null, "", "not json", "{}", "[]", "{\"op\":\"NOT\",\"args\":[{\"course\":\"CSE-017\"}]}",
				"{\"op\":\"OR\",\"args\":[]}", "{\"op\":\"OR\",\"args\":[{\"course\":\"CSE-017\"},{\"test\":\"ALEKS\"}]}",
				"{\"course\":\"CSE-017\",\"minGrade\":\"C\"}", "{\"op\":\"OR\",\"min\":2,\"args\":[{\"course\":\"CSE-017\"}]}" }) {
			assertThat(JdbcRequirementCatalog.rule(expression, Map.of())).as(String.valueOf(expression)).isNull();
		}
	}

	@Test
	void onlyBannersOwnWordingIsPassedOn() {
		assertThat(JdbcRequirementCatalog.bannerWording(
				"Catalog Prerequisites And/Or Test Score Subject Course Number Level Grade Writing 001 Undergraduate TR Or English 001 Undergraduate TR"))
			.isEqualTo("Writing 001 Undergraduate TR Or English 001 Undergraduate TR");
		assertThat(JdbcRequirementCatalog.bannerWording("CSE 109 (course-level catalog)")).isNull();
		assertThat(JdbcRequirementCatalog.bannerWording(null)).isNull();
	}

	@Test
	void theQueriesAreParameterizedAndReadOnly() {
		for (String sql : List.of(JdbcRequirementCatalog.STATUSES, JdbcRequirementCatalog.RULES, JdbcRequirementCatalog.TITLES,
				JdbcRequirementCatalog.CROSS_LISTINGS)) {
			assertThat(sql).startsWith("SELECT").contains("term_code = ?");
			assertThat(sql.toUpperCase()).doesNotContain("INSERT ", "UPDATE ", "DELETE ", "DROP ", "ALTER ", "TRUNCATE ", "CREATE ", ";");
		}
	}

	@Test
	void otherSchemasAndUnknownTermsNeverQuery() {
		var other = new JdbcRequirementCatalog(null, TERMS, "catalog_live", Duration.ZERO);   // a null JdbcClient would throw if it queried
		assertThat(other.requirementsFor("2027-SPRING", "CSE-017")).isEmpty();
		var serving = new JdbcRequirementCatalog(null, TERMS, "catalog_serving", Duration.ZERO);
		assertThat(serving.requirementsFor("2099-FALL", "CSE-017")).isEmpty();
		assertThat(serving.requirementsFor("2027-SPRING", " ")).isEmpty();
	}

}

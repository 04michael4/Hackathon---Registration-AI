package io.github.michael04.registration.engine;

import static io.github.michael04.registration.engine.EngineFixtures.assertValid;
import static io.github.michael04.registration.engine.EngineFixtures.lecture;
import static io.github.michael04.registration.engine.EngineFixtures.meeting;
import static io.github.michael04.registration.engine.EngineFixtures.required;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Set;

import org.junit.jupiter.api.Test;

import io.github.michael04.registration.engine.SelectionIssue.Type;

/** ECO-325 and MKT-325 are one class under two codes, with two sections each: 12:10 and 13:35 on Tuesday and Thursday. */
class ExcludedCoursesTest {

	private static final ScheduleSolver SOLVER = new BacktrackingScheduleSolver();
	private static final ElectiveAdvisor ADVISOR = new ElectiveAdvisor(SOLVER);
	private static final SoftWeights WANTS_ELECTIVES = new SoftWeights(null, 0, null, 0, Set.of(), 0, 0, 3);
	private static final CourseOption CSE_017 = required("CSE-017", lecture("41001", "CSE-017", 3, meeting("MWF", "09:00", "09:50")));

	private static CourseOption eco(boolean required) {
		return new CourseOption("ECO-325", required, List.of(
				lecture("12330", "ECO-325", 3, meeting("TR", "12:10", "13:25")),
				lecture("12811", "ECO-325", 3, meeting("TR", "13:35", "14:50"))), Set.of("MKT-325"));
	}

	private static CourseOption mkt(boolean required) {
		return new CourseOption("MKT-325", required, List.of(
				lecture("12316", "MKT-325", 3, meeting("TR", "12:10", "13:25")),
				lecture("12507", "MKT-325", 3, meeting("TR", "13:35", "14:50"))), Set.of("ECO-325"));
	}

	private static ScheduleProblem problem(int maxResults, CourseOption... courses) {
		return new ScheduleProblem(List.of(courses), new Constraints(1, 18, List.of()), WANTS_ELECTIVES, maxResults);
	}

	private static List<Type> types(SelectionReport report) {
		return report.issues().stream().map(SelectionIssue::type).toList();
	}

	@Test
	void twoElectivesGiveSchedulesWithEitherCodeButNeverBoth() {
		ScheduleProblem problem = problem(10, CSE_017, eco(false), mkt(false));

		ScheduleResult result = SOLVER.solve(problem);

		assertValid(problem, result);
		List<List<String>> courses = result.schedules().stream()
			.map(s -> s.sections().stream().map(SectionOption::courseId).toList()).distinct().toList();
		assertEquals(Set.of(List.of("CSE-017", "ECO-325"), List.of("CSE-017", "MKT-325"), List.of("CSE-017")), Set.copyOf(courses));
	}

	@Test
	void twoRequiredCodesGiveNoScheduleAndSayWhy() {
		ScheduleResult result = SOLVER.solve(problem(5, eco(true), mkt(true)));

		assertTrue(result.schedules().isEmpty());
		assertEquals("ECO-325 and MKT-325 can't both be taken: there is no credit for both. Keep one.", result.diagnostics().getFirst());
		assertTrue(result.diagnostics().contains("Suggestion: making MKT-325 optional gives schedules without it."));
	}

	@Test
	void anElectiveExcludedByARequiredCourseIsOfferedAsAReplacementNotForAnotherSemester() {
		ScheduleProblem problem = problem(5, eco(true), mkt(false));

		ElectiveAdvice advice = ADVISOR.explainElectives(problem, SOLVER.solve(problem)).getFirst();

		assertEquals(ElectiveAdvice.Status.CANNOT_FIT, advice.status());
		assertEquals(List.of("Take MKT-325 instead of ECO-325; there is no credit for both."), advice.fixes());
	}

	@Test
	void anElectiveLeftOutForTheOtherCodeIsNotToldToBeAddedByHand() {
		ScheduleProblem problem = problem(1, CSE_017, eco(false), mkt(false));

		ElectiveAdvice advice = ADVISOR.explainElectives(problem, SOLVER.solve(problem)).getLast();

		assertEquals("MKT-325", advice.courseId());
		assertEquals(List.of("There is no credit for both MKT-325 and ECO-325. To take MKT-325, remove ECO-325."), advice.fixes());
	}

	@Test
	void manualModeReportsThePairOnceWhateverTheirTimes() {
		ScheduleProblem problem = problem(1, eco(false), mkt(false));
		for (String mktCrn : List.of("12316", "12507")) {   // the same time as 12330, then a different one
			SelectionReport report = new SelectionChecker().check(problem, List.of("12330", mktCrn));
			assertEquals(List.of(Type.CREDIT_EXCLUSION), types(report), mktCrn);
			assertEquals(List.of(mktCrn.equals("12316") ? "12316" : "12330", mktCrn.equals("12316") ? "12330" : "12507"),
					report.issues().getFirst().crns());
			assertFalse(report.complete());
		}
	}

	@Test
	void manualModeGreysOutTheOtherCode() {
		SelectionReport report = new SelectionChecker().check(problem(1, eco(false), mkt(false)), List.of("12330"));

		SectionFit other = report.candidates().stream().filter(c -> c.crn().equals("12507")).findFirst().orElseThrow();
		assertFalse(other.fits());
		assertEquals(List.of("There is no credit for both MKT-325 and ECO-325."), other.reasons());
		assertTrue(report.complete());
	}

	@Test
	void suggestionsLeaveOutTheOtherCodeEvenWhenOnlyOneSideListsIt() {
		ScheduleProblem problem = problem(1, CSE_017, eco(true));
		CourseOption oneSided = new CourseOption("MKT-325", false, mkt(false).sections());

		assertTrue(ADVISOR.suggestElectives(problem, List.of("41001", "12330"), List.of(oneSided), 5).isEmpty());
		// ECO-325 is wanted but not placed yet, so MKT-325 is still possible.
		assertEquals(1, ADVISOR.suggestElectives(problem, List.of("41001"), List.of(oneSided), 5).size());
	}

	@Test
	void droppingSectionsKeepsTheRule() {
		CourseOption left = eco(true).excluding(s -> s.crn().equals("12330"));

		assertEquals(Set.of("MKT-325"), left.excludedCourseIds());
		assertTrue(left.withRequired(false).excludes(mkt(false)));
	}

}

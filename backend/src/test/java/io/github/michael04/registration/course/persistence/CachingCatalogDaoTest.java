package io.github.michael04.registration.course.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The cache must return exactly what the database would, with fewer queries. */
class CachingCatalogDaoTest {

	private static final String TERM = FakeCatalogDao.BANNER;

	private final FakeCatalogDao database = new FakeCatalogDao();

	private final CachingCatalogDao dao = new CachingCatalogDao(database, Duration.ofMinutes(10));

	@BeforeEach
	void twoCourses() {
		database.courses = List.of(FakeCatalogDao.CSE_007, new CatalogDao.CourseRow("CSE-017", "Data Structures", 3));
		database.sections = List.of(FakeCatalogDao.LECTURE, FakeCatalogDao.LAB_062, FakeCatalogDao.LAB_060,
				new CatalogDao.SectionRow("CSE-017", "20001", "010", 3, "LECTURE", null, "UNKNOWN"));
	}

	@Test
	void answersAreTheSameAsTheDatabaseInTheSameOrder() {
		assertThat(dao.termHasCourses(TERM)).isTrue();
		assertThat(dao.courses(TERM)).isEqualTo(database.courses);
		assertThat(dao.course(TERM, "CSE-017")).isEqualTo(database.course(TERM, "CSE-017"));
		assertThat(dao.course(TERM, "CSE-999")).isEmpty();
		for (List<String> ids : List.of(List.of("CSE-007"), List.of("CSE-017"), List.of("CSE-017", "CSE-007"))) {
			assertThat(dao.sections(TERM, ids)).isEqualTo(database.sections(TERM, ids));
		}
		for (List<String> crns : List.of(List.of("13132"), List.of("20001"), List.of("13132", "12275"))) {
			assertThat(dao.meetings(TERM, crns)).isEqualTo(database.meetings(TERM, crns));
		}
	}

	@Test
	void openingEveryCourseRunsEachQueryOnce() {
		for (int i = 0; i < 3; i++) {
			for (String id : List.of("CSE-007", "CSE-017")) {
				dao.termHasCourses(TERM);
				dao.course(TERM, id);
				dao.meetings(TERM, dao.sections(TERM, List.of(id)).stream().map(CatalogDao.SectionRow::crn).toList());
			}
		}
		assertThat(database.calls).hasSize(4);
	}

	@Test
	void anIdOutsideTheTermIsLeftToTheDatabase() {
		dao.sections(TERM, List.of("CSE-999"));
		dao.meetings(TERM, List.of("99999"));
		assertThat(database.calls).contains("sections[" + TERM + ", [CSE-999]]", "meetings[" + TERM + ", [99999]]");
	}

	@Test
	void anOutageIsReportedAndTheNextCallRecovers() {
		database.failure = new CatalogUnavailableException();
		assertThatThrownBy(() -> dao.sections(TERM, List.of("CSE-007"))).isInstanceOf(CatalogUnavailableException.class);
		database.failure = null;
		assertThat(dao.sections(TERM, List.of("CSE-007"))).hasSize(3);
	}

}

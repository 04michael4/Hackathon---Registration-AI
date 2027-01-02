package io.github.michael04.registration.course;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class CourseQueryRankTest {

	private static final CourseSummary CSE_017 = new CourseSummary("CSE-017", "Programming and Data Structures", 3);

	@ParameterizedTest
	@CsvSource({ "CSE 017,0", "cse017,0", "CSE-17,0", "'  cse   17 ',0", "17,0", "programming and data structures,0",
			"cs,1", "CSE,1", "CSE 0,1", "cse1,1", "CSE-01,1",
			"prog,2", "01,2",
			"data str,3", "cse data,3", "cse017 prog,3",
			"gram,4", "ruct ata,4",
			"cse 18,-1", "cse 7,-1", "calculus,-1", "data xyz,-1", "--,-1", "%,-1" })
	void betterMatchesRankLower(String q, int rank) {
		assertThat(CourseQuery.rank(CSE_017, q)).isEqualTo(rank);
	}

	@Test
	void specialTopicsMatchTheirNumberAndTopic() {
		var topic = new CourseSummary("CSE-398-042", "Advanced Operating Systems", 3);
		assertThat(CourseQuery.rank(topic, "cse 398")).isEqualTo(1);
		assertThat(CourseQuery.rank(topic, "cse 398-042")).isEqualTo(0);
		assertThat(CourseQuery.rank(topic, null)).isEqualTo(CourseQuery.NO_MATCH);
	}

}

package io.github.michael04.registration.course;

import java.util.List;

/**
 * What the research recorded about a course's requirements, including that something was looked for and not listed. The student is never
 * checked against any of it. A {@code null} status means the information is missing, which is not the same as "none".
 *
 * @param prerequisiteStatus {@code RULE_DEFINED}, {@code TEXT_ONLY}, {@code NONE_LISTED}, {@code USER_CONFIRMED_NONE} or {@code null}
 * @param prerequisiteRule the structured rule, or {@code null} when there is none or it is not stored in a form that is understood in full
 * @param prerequisiteSourceText Banner's own wording (with its grade codes), or {@code null} when only a team summary is stored
 * @param corequisiteStatus same values as {@code prerequisiteStatus}
 * @param restrictionStatus same values as {@code prerequisiteStatus}
 * @param crossListings other codes reported for the same class
 */
public record CourseRequirements(String prerequisiteStatus, PrerequisiteRule prerequisiteRule, String prerequisiteSourceText,
		String corequisiteStatus, String restrictionStatus, List<CrossListing> crossListings) {

	public CourseRequirements {
		crossListings = crossListings == null ? List.of() : List.copyOf(crossListings);
	}

	/** @param verified false while neither Banner nor the Registrar confirms the listing (every stored one today) */
	public record CrossListing(String courseId, boolean verified) {
	}

}

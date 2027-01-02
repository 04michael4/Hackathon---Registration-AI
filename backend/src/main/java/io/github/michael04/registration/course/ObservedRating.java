package io.github.michael04.registration.course;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * What students really gave an instructor on Rate My Professors, as last fetched. Opinion, not a catalog fact, and never mixed with the
 * PREDICTED values of {@link InstructorRating}.
 *
 * @param name the instructor as Banner lists them ("Last, First")
 * @param rating overall rating, 1.0 to 5.0 (5 is best); {@code null} when the profile has no reviews
 * @param difficulty 1.0 to 5.0 (5 is hardest); {@code null} when the profile has no reviews
 * @param wouldTakeAgainPercent 0 to 100, or {@code null} when unknown
 * @param ratingCount reviews the values rest on; 0 for a profile without reviews
 * @param lowSample true when the source marks the count as too small to trust
 * @param profileUrl the instructor's Rate My Professors page
 * @param department the department that page lists, so a reader can spot a namesake
 * @param matchConfirmed true when a person confirmed the match; false when it was accepted because the name is exact and unique at Lehigh
 * @param fetchedAt when the values were read
 */
public record ObservedRating(String name, BigDecimal rating, BigDecimal difficulty, BigDecimal wouldTakeAgainPercent, int ratingCount,
		boolean lowSample, String profileUrl, String department, boolean matchConfirmed, Instant fetchedAt) {
}

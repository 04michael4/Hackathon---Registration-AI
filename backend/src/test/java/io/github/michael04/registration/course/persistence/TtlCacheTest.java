package io.github.michael04.registration.course.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import org.junit.jupiter.api.Test;

class TtlCacheTest {

	private final AtomicLong now = new AtomicLong();

	private final AtomicInteger loads = new AtomicInteger();

	private final TtlCache<String, Integer> cache = new TtlCache<>(Duration.ofSeconds(10), now::get);

	@Test
	void aValueIsLoadedOnceUntilItExpires() {
		assertThat(cache.get("a", loads::incrementAndGet)).isEqualTo(1);
		now.addAndGet(Duration.ofSeconds(9).toNanos());
		assertThat(cache.get("a", loads::incrementAndGet)).isEqualTo(1);
		now.addAndGet(Duration.ofSeconds(1).toNanos());
		assertThat(cache.get("a", loads::incrementAndGet)).isEqualTo(2);
	}

	@Test
	void keysAreIndependent() {
		assertThat(cache.get("a", loads::incrementAndGet)).isEqualTo(1);
		assertThat(cache.get("b", loads::incrementAndGet)).isEqualTo(2);
	}

	@Test
	void aFailedLoadIsNotRemembered() {
		assertThatThrownBy(() -> cache.get("a", () -> {
			throw new CatalogUnavailableException();
		})).isInstanceOf(CatalogUnavailableException.class);
		assertThat(cache.get("a", loads::incrementAndGet)).isEqualTo(1);
	}

	@Test
	void zeroTurnsTheCacheOff() {
		var off = new TtlCache<String, Integer>(Duration.ZERO, now::get);
		assertThat(off.get("a", loads::incrementAndGet)).isEqualTo(1);
		assertThat(off.get("a", loads::incrementAndGet)).isEqualTo(2);
	}

	@Test
	void concurrentCallersShareOneLoad() throws Exception {
		var start = new CountDownLatch(1);
		try (var pool = Executors.newFixedThreadPool(8)) {
			for (int i = 0; i < 8; i++) {
				pool.submit(() -> {
					start.await();
					return cache.get("a", loads::incrementAndGet);
				});
			}
			start.countDown();
		}
		assertThat(loads).hasValue(1);
	}

}

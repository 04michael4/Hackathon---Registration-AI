package io.github.michael04.registration.course.persistence;

import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

/**
 * Keeps loaded catalog data in memory for a short time, because every query to a remote database costs a network round trip.
 *
 * <p>Concurrent callers of one key share a single load. A load that throws is not remembered, so the next call tries again. A zero
 * duration turns the cache off.
 */
final class TtlCache<K, V> {

	private final long ttlNanos;

	private final LongSupplier nanoClock;

	private final ConcurrentHashMap<K, Entry<V>> entries = new ConcurrentHashMap<>();

	TtlCache(Duration ttl) {
		this(ttl, System::nanoTime);
	}

	TtlCache(Duration ttl, LongSupplier nanoClock) {
		this.ttlNanos = ttl.toNanos();
		this.nanoClock = nanoClock;
	}

	/** The loader must not return {@code null} and must not call this cache again. */
	V get(K key, Supplier<V> loader) {
		if (ttlNanos <= 0) {
			return loader.get();
		}
		Entry<V> current = entries.get(key);
		if (isFresh(current)) {
			return current.value();
		}
		return entries.compute(key, (k, existing) -> isFresh(existing) ? existing
				: new Entry<>(loader.get(), nanoClock.getAsLong())).value();
	}

	private boolean isFresh(Entry<V> entry) {
		return entry != null && nanoClock.getAsLong() - entry.loadedAt() < ttlNanos;
	}

	private record Entry<V>(V value, long loadedAt) {
	}

}

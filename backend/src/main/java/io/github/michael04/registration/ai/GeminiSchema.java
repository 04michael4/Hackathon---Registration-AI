package io.github.michael04.registration.ai;

import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import com.fasterxml.jackson.annotation.JsonPropertyDescription;

/**
 * Derives a JSON Schema from a record, as the Anthropic SDK does for Claude, so both providers share one
 * contract. Every property is required, {@code Optional} ones are nullable, enums list their constants, and
 * {@link JsonPropertyDescription} texts are included. Uses only keywords Gemini supports.
 */
final class GeminiSchema {

	private GeminiSchema() {
	}

	static Map<String, Object> of(Class<? extends Record> type) {
		return object(type);
	}

	private static Map<String, Object> object(Class<?> type) {
		var properties = new LinkedHashMap<String, Object>();
		for (RecordComponent component : type.getRecordComponents()) {
			Map<String, Object> schema = schema(component.getGenericType());
			description(type, component.getName()).ifPresent(text -> schema.put("description", text));
			properties.put(component.getName(), schema);
		}
		var schema = new LinkedHashMap<String, Object>();
		schema.put("type", "object");
		schema.put("properties", properties);
		schema.put("required", new ArrayList<>(properties.keySet()));
		schema.put("additionalProperties", false);
		return schema;
	}

	private static Map<String, Object> schema(Type type) {
		var schema = new LinkedHashMap<String, Object>();
		if (type == String.class) {
			schema.put("type", "string");
			return schema;
		}
		if (type == Integer.class) {
			schema.put("type", "integer");
			return schema;
		}
		if (type instanceof Class<?> raw && raw.isEnum()) {
			schema.put("type", "string");
			schema.put("enum", Arrays.stream(raw.getEnumConstants()).map(c -> ((Enum<?>) c).name()).toList());
			return schema;
		}
		if (type instanceof Class<?> raw && raw.isRecord()) {
			return object(raw);
		}
		if (type instanceof ParameterizedType parameterized) {
			Type argument = parameterized.getActualTypeArguments()[0];
			if (parameterized.getRawType() == List.class) {
				schema.put("type", "array");
				schema.put("items", schema(argument));
				return schema;
			}
			if (parameterized.getRawType() == Optional.class && (argument == String.class || argument == Integer.class)) {
				schema.put("type", List.of(argument == String.class ? "string" : "integer", "null"));
				return schema;
			}
		}
		throw new IllegalStateException("GeminiSchema does not support the type " + type);
	}

	// The annotation can't target record components, but the compiler copies it to the backing field.
	private static Optional<String> description(Class<?> type, String name) {
		try {
			return Optional.ofNullable(type.getDeclaredField(name).getAnnotation(JsonPropertyDescription.class))
				.map(JsonPropertyDescription::value);
		}
		catch (NoSuchFieldException ex) {
			throw new IllegalStateException(ex);
		}
	}

}

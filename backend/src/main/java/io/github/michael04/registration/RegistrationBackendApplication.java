package io.github.michael04.registration;

import java.util.Map;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class RegistrationBackendApplication {

	/**
	 * Reads the git-ignored root {@code .env}, whether started from {@code backend/} or the repository root. A missing file
	 * is fine, and real environment variables win over it. This is set here, not in application.properties, so tests
	 * never pick up a developer's keys or database.
	 */
	public static void main(String[] args) {
		SpringApplication application = new SpringApplication(RegistrationBackendApplication.class);
		application.setDefaultProperties(Map.of("spring.config.import",
				"optional:file:./.env[.properties],optional:file:../.env[.properties]"));
		application.run(args);
	}

}

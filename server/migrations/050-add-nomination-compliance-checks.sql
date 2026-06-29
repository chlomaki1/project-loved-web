CREATE TABLE `nomination_compliance_checks` (
	`nomination_id` MEDIUMINT UNSIGNED NOT NULL,
	`checked_at` DATETIME NOT NULL,
	`error` VARCHAR(255) NULL,
	`set_level_result` JSON NULL,
	`beatmap_results` JSON NULL,
	PRIMARY KEY (`nomination_id`),
	CONSTRAINT `nomination_compliance_checks_nomination_id`
		FOREIGN KEY (`nomination_id`) REFERENCES `nominations` (`id`) ON DELETE CASCADE
);

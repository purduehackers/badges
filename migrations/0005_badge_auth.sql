CREATE TABLE `badge_auth_account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `badge_auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `badge_auth_provider_subject` ON `badge_auth_account` (`provider_id`,`account_id`);
CREATE INDEX `badge_auth_account_user` ON `badge_auth_account` (`user_id`);
CREATE TABLE `badge_auth_session` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `badge_auth_user`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE UNIQUE INDEX `badge_auth_session_token_unique` ON `badge_auth_session` (`token`);
CREATE INDEX `badge_auth_session_user` ON `badge_auth_session` (`user_id`);
CREATE TABLE `badge_auth_user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

CREATE UNIQUE INDEX `badge_auth_user_email_unique` ON `badge_auth_user` (`email`);
CREATE TABLE `badge_auth_verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

CREATE INDEX `badge_auth_verification_identifier` ON `badge_auth_verification` (`identifier`);
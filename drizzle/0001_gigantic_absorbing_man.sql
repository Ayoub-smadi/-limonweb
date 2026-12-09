CREATE TABLE `store_admin_accounts` (
	`id` int NOT NULL,
	`username` varchar(40) NOT NULL,
	`password_salt` varchar(32) NOT NULL,
	`password_hash` varchar(128) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_admin_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `store_admin_accounts_username_unique` UNIQUE(`username`)
);
--> statement-breakpoint
CREATE TABLE `store_admin_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`admin_id` int NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`expires_at` timestamp NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_admin_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `store_admin_sessions_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `store_products` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`image_url` varchar(700) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_products_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `store_promotions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`text` text NOT NULL,
	`is_visible` int NOT NULL DEFAULT 1,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_promotions_id` PRIMARY KEY(`id`)
);

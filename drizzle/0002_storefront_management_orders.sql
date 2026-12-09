CREATE TABLE `store_categories` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(120) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_categories_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `store_order_items` (
	`id` int AUTO_INCREMENT NOT NULL,
	`order_id` int NOT NULL,
	`product_id` int,
	`product_name` varchar(120) NOT NULL,
	`quantity` int NOT NULL,
	CONSTRAINT `store_order_items_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `store_orders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`customer_name` varchar(120) NOT NULL,
	`customer_phone` varchar(40) NOT NULL,
	`delivery_address` text NOT NULL,
	`status` enum('received','in_transit','delivered') NOT NULL DEFAULT 'received',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_orders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `store_settings` (
	`id` int NOT NULL,
	`site_name` varchar(120) NOT NULL,
	`logo_url` varchar(700) NOT NULL,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `store_settings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `store_products` ADD `category_id` int;--> statement-breakpoint
CREATE INDEX `store_categories_name_idx` ON `store_categories` (`name`);--> statement-breakpoint
CREATE INDEX `store_order_items_order_idx` ON `store_order_items` (`order_id`);--> statement-breakpoint
CREATE INDEX `store_orders_created_idx` ON `store_orders` (`created_at`);--> statement-breakpoint
CREATE INDEX `store_orders_status_idx` ON `store_orders` (`status`);--> statement-breakpoint
CREATE INDEX `store_products_category_idx` ON `store_products` (`category_id`);
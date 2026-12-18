.PHONY: help install dev build lint format generate-api format-openapi sync-api up up-build down logs

help:
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'

# =============================================================================
# Local development (pnpm)
# =============================================================================

install: ## Install dependencies
	pnpm install

dev: ## Start Next.js dev server with Turbopack
	pnpm dev

build: ## Build for production
	pnpm build

lint: ## Run oxlint
	pnpm lint

format: ## Format source files with oxfmt
	pnpm format

generate-api: ## Regenerate the API client and types from openapi.json
	pnpm generate:api

format-openapi: ## Write openapi.json in its canonical form
	pnpm format:openapi

sync-api: ## Copy openapi.json from firebim-api-server at REF (LOCAL=<clone> reads a local clone) and regenerate the client
	@test -n "$(REF)" || { echo 'Usage: make sync-api REF=<branch, tag or commit> [LOCAL=../firebim-api-server]'; exit 1; }
	python3 -B scripts/sync_openapi.py sync --ref "$(REF)" $(if $(LOCAL),--local "$(LOCAL)")
	pnpm generate:api

# =============================================================================
# Docker Compose
# =============================================================================

up: ## Start webapp container (detached)
	docker compose up -d

up-build: ## Rebuild and start webapp container (detached)
	docker compose up -d --build

down: ## Stop and remove webapp container
	docker compose down

logs: ## Tail webapp container logs
	docker compose logs -f webapp

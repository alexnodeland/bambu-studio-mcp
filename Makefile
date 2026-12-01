# Every check runs through here: CI calls these targets and the hooks call them, so a green `make check`
# on your Mac is a green CI. Tools come from .prototools (bun) and bun.lock (everything else).
.DEFAULT_GOAL := help
SHELL := bash
.SHELLFLAGS := -euo pipefail -c
BUN := bun
X := $(BUN) x --bun --no-install

.PHONY: help
help: ## List the targets
	@grep -E '^[a-z][a-z-]*:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  \033[1m%-12s\033[0m %s\n", $$1, $$2}'

.PHONY: install
install: ## Install dependencies and the git hooks
	$(BUN) install --frozen-lockfile
	$(X) prek install --install-hooks || echo "prek is not installed: see CONTRIBUTING.md"

.PHONY: fmt
fmt: ## Format and fix what Biome can
	$(X) biome check --write .

.PHONY: lint
lint: ## Biome: lint and formatting, no writes
	$(X) biome check .

.PHONY: typecheck
typecheck: ## TypeScript, strict
	$(X) tsc -p tsconfig.json --noEmit

.PHONY: test
test: ## Unit tests
	$(X) vitest run

.PHONY: cov
cov: ## Unit tests under the 100 % coverage gate
	$(X) vitest run --coverage

.PHONY: knip
knip: ## Unused files, exports and dependencies
	$(X) knip

.PHONY: jxa
jxa: ## Compile every JXA script with osacompile (macOS only)
	@for f in jxa/*.js; do \
	  [ "$$f" = jxa/prelude.js ] && continue; \
	  out=$$(mktemp -t bsm).scpt; cat jxa/prelude.js "$$f" > "$$out.js"; \
	  osacompile -l JavaScript -o "$$out" "$$out.js" || { echo "$$f does not compile"; exit 1; }; \
	  rm -f "$$out" "$$out.js"; \
	done; echo "jxa: every script compiles"

.PHONY: build
build: ## Compile to dist/
	rm -rf dist
	$(X) tsc -p tsconfig.build.json

.PHONY: smoke
smoke: build ## Run the built binary: help, version, and an MCP server that lists its tools
	node dist/bin.js --version
	node dist/bin.js help >/dev/null
	node scripts/smoke-mcp.mjs

.PHONY: pack
pack: build ## What npm would publish, and that it is what we mean to ship
	$(BUN) run publint
	npm pack --dry-run 2>&1 | tee /dev/stderr | grep -q 'jxa/prelude.js'

.PHONY: check
check: lint typecheck cov knip smoke ## Everything CI runs on Linux
	@echo "check: all green"

.PHONY: live
live: build ## Read-only checks against the real Bambu Studio on this Mac (never sends)
	node dist/bin.js doctor
	node dist/bin.js instances

.PHONY: inspect
inspect: build ## Open the server in the MCP Inspector
	npx @modelcontextprotocol/inspector node dist/bin.js serve

.PHONY: clean
clean: ## Remove build output and coverage
	rm -rf dist coverage

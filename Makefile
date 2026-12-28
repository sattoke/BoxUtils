# [Prerequisite]
# - Pandoc must be installed.

NODE = node
PANDOC = pandoc
PANDOC_OPTIONS = --standalone --self-contained --toc --toc-depth=2 --from markdown+pandoc_title_block+autolink_bare_uris+footnotes-ascii_identifiers+header_attributes+definition_lists+multiline_tables-hard_line_breaks --to html5 --metadata=title:BoxUtils

VERSION_FILE = VERSION
MANIFEST_SRC = manifest.json.tmpl
MANIFEST_DST = manifest.json

README_MD = README.md
README_CSS = README.css
README_SRCS = $(README_MD) $(README_CSS) $(wildcard docs/*.png docs/*.svg)
README_DST = README.html
PRIVACY_POLICY = PrivacyPolicy.md

FILES_TO_FORMAT = $(README_MD) $(README_CSS) $(PRIVACY_POLICY) src

.PHONY: all package format
all: $(MANIFEST_DST) $(README_DST) format

$(README_DST): $(README_SRCS)
	$(PANDOC) $(PANDOC_OPTIONS) --css $(README_CSS) --output $@ $(README_MD)

define render_manifest
const fs = require("node:fs");
const version = fs.readFileSync("$(VERSION_FILE)", "utf8").trim();
const match = /^((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?:-dev|-(?:beta|rc)\.[1-9]\d*)?$$/.exec(version);
if (!match || match[1] === "0.0.0" || match[1].split(".").some(n => Number(n) > 65535))
  throw Error("Invalid BoxUtils VERSION");
const name = version === match[1] ? "" : "\n" + " ".repeat(2) + "\"version_name\": " + JSON.stringify(version) + ",";
const json = fs.readFileSync("$<", "utf8").replace("__VERSION__", match[1]).replace("__VERSION_NAME__", name);
JSON.parse(json);
fs.writeFileSync("$@", json);
endef

$(MANIFEST_DST): $(MANIFEST_SRC) $(VERSION_FILE) Makefile
	@$(NODE) -e '$(strip $(render_manifest))'

package: $(MANIFEST_DST) $(README_DST)
	@set -eu; \
	version=$$($(NODE) -p 'const m = require("./manifest.json"); m.version_name || m.version'); \
	mkdir -p dist; \
	tmp=$$(mktemp -d dist/build.XXXXXX); \
	trap 'rm -rf "$$tmp"' EXIT; \
	zip -q "$$tmp/package.zip" $(MANIFEST_DST) $(README_DST) LICENSE $(PRIVACY_POLICY) \
	  src/*.js src/vendor/marked.esm.js src/vendor/marked.LICENSE src/vendor/reader-worker.js src/vendor/reader-mermaid.js src/vendor/reader-worker.LICENSE src/vendor/stix-two-math.woff2 src/vendor/stix-two-math.LICENSE src/*.css src/*.html _locales/*/messages.json icons/boxutils_*.png; \
	mv "$$tmp/package.zip" "dist/BoxUtils-$$version.zip"; \
	echo "dist/BoxUtils-$$version.zip"

format:
	npx prettier --write $(FILES_TO_FORMAT)

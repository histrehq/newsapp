APP = newsapp

# The platform to build and install for: mac or linux. It is worked out from this
# machine; pass PLATFORM=mac or PLATFORM=linux to say it yourself. The app is built
# on the machine it is installed on, because the database library is compiled per
# platform, so a platform other than this machine's is refused.
HOST     := $(if $(filter Darwin,$(shell uname -s)),mac,linux)
PLATFORM ?= $(HOST)

# Where `make install` puts the app.
#   mac:   $(APP_DIR)/newsapp.app
#   linux: $(PREFIX)/opt/newsapp, with a launcher in $(PREFIX)/bin and a menu entry
APP_DIR ?= /Applications
PREFIX  ?= $(HOME)/.local
# LAUNCH=0 installs without starting the app.
LAUNCH  ?= 1

.DEFAULT_GOAL := help

.PHONY: help setup dev build run check test smoke pack install uninstall sandbox clean \
	platform install-mac install-linux uninstall-mac uninstall-linux

help:
	@echo "newsapp (this machine: $(HOST))"
	@echo ""
	@echo "  make setup       Install npm dependencies"
	@echo "  make dev         Run the app with hot reload"
	@echo "  make run         Build and run the app from out/"
	@echo "  make build       Build into out/"
	@echo "  make test        Type-check and run the unit tests"
	@echo "  make smoke       Build, then drive the app through its views (needs the network)"
	@echo "  make pack        Build the app as it is installed, into release/"
	@echo "  make install     Build, install and start the app"
	@echo "                     mac:   $(APP_DIR)/$(APP).app"
	@echo "                     linux: $(PREFIX)/opt/$(APP), $(PREFIX)/bin/$(APP), a menu entry"
	@echo "  make uninstall   Remove the installed app; what it has stored is kept"
	@echo "  make sandbox     Linux, with sudo: let the installed app sandbox its pages, on a"
	@echo "                   system where it will not start without that"
	@echo "  make clean       Remove out/, release/ and test-results/"
	@echo ""
	@echo "Options: PLATFORM=mac|linux (default: this machine), APP_DIR=, PREFIX=, LAUNCH=0"

setup:
	npm install

dev:
	npm run dev

build:
	npm run build

run:
	npm start

check:
	npm run check

test: check
	npm test

smoke: build
	npm run smoke

platform:
	@case "$(PLATFORM)" in mac|linux) ;; *) echo "PLATFORM must be mac or linux, not '$(PLATFORM)'"; exit 2;; esac
	@if [ "$(PLATFORM)" != "$(HOST)" ]; then \
		echo "This machine is $(HOST); the app for $(PLATFORM) has to be built on $(PLATFORM)."; exit 2; \
	fi

# The app as it is installed: release/mac*/newsapp.app, or release/linux*unpacked/.
# On a Mac it is signed with a Developer ID identity if the keychain has one, so that
# the keychain keeps trusting it with the API key from one build to the next.
pack: platform build
	rm -rf release
	npx electron-builder --dir --$(PLATFORM)

install: pack install-$(PLATFORM)

uninstall: platform uninstall-$(PLATFORM)

# ---------------------------------------------------------------------------
# macOS
# ---------------------------------------------------------------------------

install-mac:
	-pkill -x $(APP) 2>/dev/null
	rm -rf "$(APP_DIR)/$(APP).app"
	mkdir -p "$(APP_DIR)"
	ditto "$$(ls -d release/mac*/$(APP).app | head -1)" "$(APP_DIR)/$(APP).app"
	@if [ "$(LAUNCH)" = "1" ]; then \
		open -g "$(APP_DIR)/$(APP).app" || (sleep 1 && open -g "$(APP_DIR)/$(APP).app"); \
	fi
	@echo "Installed $(APP_DIR)/$(APP).app"

uninstall-mac:
	-pkill -x $(APP) 2>/dev/null
	rm -rf "$(APP_DIR)/$(APP).app"
	@echo "Removed $(APP_DIR)/$(APP).app. Its data is still in ~/Library/Application Support/$(APP)."

# ---------------------------------------------------------------------------
# Linux: for one user, without root
# ---------------------------------------------------------------------------

install-linux:
	-pkill -x $(APP) 2>/dev/null
	rm -rf "$(PREFIX)/opt/$(APP)"
	mkdir -p "$(PREFIX)/opt" "$(PREFIX)/bin" "$(PREFIX)/share/applications" "$(PREFIX)/share/icons/hicolor/512x512/apps"
	cp -a "$$(ls -d release/linux*unpacked | head -1)" "$(PREFIX)/opt/$(APP)"
	ln -sfn "$(PREFIX)/opt/$(APP)/$(APP)" "$(PREFIX)/bin/$(APP)"
	cp build/icons/512x512.png "$(PREFIX)/share/icons/hicolor/512x512/apps/$(APP).png"
	@printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=$(APP)' \
		'Comment=A calmer way to read Hacker News' 'Exec=$(PREFIX)/opt/$(APP)/$(APP)' \
		'Icon=$(APP)' 'StartupWMClass=$(APP)' \
		'Terminal=false' 'Categories=Network;News;' > "$(PREFIX)/share/applications/$(APP).desktop"
	@if [ "$(LAUNCH)" = "1" ] && [ -n "$$DISPLAY$$WAYLAND_DISPLAY" ]; then \
		(setsid "$(PREFIX)/opt/$(APP)/$(APP)" >/dev/null 2>&1 &); \
	fi
	@echo "Installed $(PREFIX)/opt/$(APP); start it with $(PREFIX)/bin/$(APP) or from the menu."
	@echo "If it stops at once and says the SUID sandbox helper is not configured, run: make sandbox"

# The app runs every page in a sandbox. Where the system does not let an ordinary program
# set one up (Ubuntu 24.04, containers), the helper that does it has to belong to root.
# Needed again after each install, which replaces the helper.
sandbox:
	sudo chown root:root "$(PREFIX)/opt/$(APP)/chrome-sandbox"
	sudo chmod 4755 "$(PREFIX)/opt/$(APP)/chrome-sandbox"

uninstall-linux:
	-pkill -x $(APP) 2>/dev/null
	rm -rf "$(PREFIX)/opt/$(APP)"
	rm -f "$(PREFIX)/bin/$(APP)" "$(PREFIX)/share/applications/$(APP).desktop" \
		"$(PREFIX)/share/icons/hicolor/512x512/apps/$(APP).png"
	@echo "Removed $(PREFIX)/opt/$(APP). Its data is still in ~/.config/$(APP)."

clean:
	rm -rf out release test-results

ROOT := $(dir $(abspath $(lastword $(MAKEFILE_LIST))))..

build-CronHandlerFunction:
	npm --prefix "$(ROOT)" run build:workers -- cron "$(ARTIFACTS_DIR)"

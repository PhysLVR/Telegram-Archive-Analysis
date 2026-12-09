# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Initial project structure
- Domain models (Message, Chat, Participant, MessageAttachment, MessageReaction, MessageLink)
- CLI skeleton with commands: version, import, validate, stats, analyze, export, inspect
- Logging configuration utilities
- Test infrastructure with pytest
- Configuration for ruff and mypy

## [0.1.0] - 2024-01-01

### Added
- Initial release with foundation components

## 2.0 — Local analytics expansion

- Added a dedicated weighted, directed Reply graph with participant inspection.
- Added advanced descriptive statistics and a staged analysis worker.
- Analysis data is read from SQLite in batches and processed away from the UI thread.
- Added appearance, density, message-display, and analysis-threshold preferences.
- Improved messenger-like message grouping and date separators.
- Removed sender-name pruning from sender lists and participant views.
- Removed the AI-only sample export directory from the distributable project.
- Added an index for reply-target lookups.

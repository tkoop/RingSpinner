<?php
declare(strict_types=1);

/*
 * RingSpinner high scores.
 *
 * GET  /api/scores.php
 *   -> { periods: { daily: [...], weekly: [...], monthly: [...], alltime: [...] } }
 *
 * POST /api/scores.php  {"score": 12}
 *   -> records an unnamed pending score, if it reaches a top 10.
 *      Returns the entry id, a one-off claim token and the periods/ranks won.
 *
 * POST /api/scores.php  {"score": 12, "name": "Tim"}
 *   -> same, but the entry is named (and therefore on the board) immediately.
 *      Used for returning players whose name is already remembered, so the
 *      score is posted even if they hit Play again / High scores right away
 *      instead of confirming a name prompt they already answered once.
 *
 * POST /api/scores.php  {"entry_id": 3, "claim_token": "...", "name": "Tim"}
 *   -> attaches (or changes) the display name on a pending/named entry.
 *
 * Unnamed pending entries never appear on a board and are deleted after an
 * hour, so leaving the prompt unanswered simply discards the score.
 */

const PERIODS = [
    'daily' => 86400,
    'weekly' => 7 * 86400,
    'monthly' => 30 * 86400,
    'alltime' => null,
];

const MAX_SCORE = 100000;
const BOARD_SIZE = 10;
const PENDING_TTL = 3600;
const NAME_MAX_LENGTH = 24;

function sendJson(array $payload, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $message, int $status = 400): void
{
    sendJson(['ok' => false, 'error' => $message], $status);
}

function dbPath(): string
{
    $configured = getenv('RINGSPINNER_DB_PATH');
    if (is_string($configured) && $configured !== '') {
        return $configured;
    }

    // <project>/api/scores.php -> <parent-of-project>/ringspinner-data/scores.sqlite3
    // The parent of the document root is outside Apache's served tree.
    $project = dirname(__DIR__);
    return dirname($project) . DIRECTORY_SEPARATOR . 'ringspinner-data' . DIRECTORY_SEPARATOR . 'scores.sqlite3';
}

function openDatabase(): PDO
{
    $path = dbPath();
    $dir = dirname($path);
    if (!is_dir($dir)) {
        mkdir($dir, 0775, true);
    }

    $pdo = new PDO('sqlite:' . $path, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA journal_mode = WAL');
    $pdo->exec('PRAGMA busy_timeout = 5000');
    $pdo->exec(
        'CREATE TABLE IF NOT EXISTS scores (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NULL,
            score INTEGER NOT NULL,
            claim_token_hash TEXT NOT NULL,
            ip_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL
        )'
    );
    $pdo->exec('CREATE INDEX IF NOT EXISTS scores_created_idx ON scores(created_at)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS scores_score_idx ON scores(score)');

    return $pdo;
}

function purgeExpiredPending(PDO $pdo, int $now): void
{
    $stmt = $pdo->prepare('DELETE FROM scores WHERE name IS NULL AND created_at < ?');
    $stmt->execute([$now - PENDING_TTL]);
}

function periodCutoff(string $period, int $now): ?int
{
    $span = PERIODS[$period];
    return $span === null ? null : $now - $span;
}

function board(PDO $pdo, string $period, int $now): array
{
    $cutoff = periodCutoff($period, $now);
    $sql = 'SELECT id, name, score, created_at FROM scores WHERE name IS NOT NULL';
    $params = [];
    if ($cutoff !== null) {
        $sql .= ' AND created_at >= ?';
        $params[] = $cutoff;
    }
    $sql .= ' ORDER BY score DESC, created_at ASC, id ASC LIMIT ' . BOARD_SIZE;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);

    $rows = [];
    $rank = 1;
    foreach ($stmt->fetchAll() as $row) {
        $rows[] = [
            'id' => (int) $row['id'],
            'rank' => $rank++,
            'name' => (string) $row['name'],
            'score' => (int) $row['score'],
            'created_at' => gmdate('c', (int) $row['created_at']),
        ];
    }
    return $rows;
}

function allBoards(PDO $pdo, int $now): array
{
    $boards = [];
    foreach (array_keys(PERIODS) as $period) {
        $boards[$period] = board($pdo, $period, $now);
    }
    return $boards;
}

function rankForScore(PDO $pdo, int $score, string $period, int $now): int
{
    $cutoff = periodCutoff($period, $now);
    $sql = 'SELECT COUNT(*) FROM scores
            WHERE name IS NOT NULL AND (score > ? OR (score = ? AND created_at < ?))';
    $params = [$score, $score, $now];
    if ($cutoff !== null) {
        $sql .= ' AND created_at >= ?';
        $params[] = $cutoff;
    }

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);

    return (int) $stmt->fetchColumn() + 1;
}

function wonPeriods(PDO $pdo, int $score, int $now): array
{
    $won = [];
    foreach (array_keys(PERIODS) as $period) {
        $rank = rankForScore($pdo, $score, $period, $now);
        if ($rank <= BOARD_SIZE) {
            $won[] = ['period' => $period, 'rank' => $rank];
        }
    }
    return $won;
}

/**
 * A better score replaces the same player's weaker entries under the same
 * name, so replaying with a higher score updates the board instead of
 * filling it with that player's old, lower scores.
 */
function dropWeakerSameNameScores(PDO $pdo, string $name, int $score, int $keepId): void
{
    $stmt = $pdo->prepare(
        'DELETE FROM scores
         WHERE id != ? AND name IS NOT NULL
           AND LOWER(name) = LOWER(?) AND score <= ?'
    );
    $stmt->execute([$keepId, $name, $score]);
}

function cleanName(string $raw): string
{
    $name = strip_tags($raw);
    $name = preg_replace('/[\p{Cc}\p{Cf}]/u', '', $name) ?? '';
    $name = preg_replace('/\s+/u', ' ', $name) ?? '';
    $name = trim($name);

    if (function_exists('mb_substr')) {
        $name = mb_substr($name, 0, NAME_MAX_LENGTH);
    } else {
        $name = substr($name, 0, NAME_MAX_LENGTH);
    }

    return trim($name);
}

function requestJson(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function clientIpHash(): string
{
    return hash('sha256', (string) ($_SERVER['REMOTE_ADDR'] ?? 'unknown'));
}

try {
    $pdo = openDatabase();
    $now = time();
    purgeExpiredPending($pdo, $now);

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
        sendJson(['ok' => true, 'periods' => allBoards($pdo, $now)]);
    }

    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        fail('Method not allowed.', 405);
    }

    $body = requestJson();

    // Claim / rename an entry. (A bare {"score":…,"name":…} payload is a new
    // submission by a returning player, handled below — not a claim.)
    if (isset($body['entry_id']) || isset($body['claim_token'])) {
        $entryId = filter_var($body['entry_id'] ?? null, FILTER_VALIDATE_INT);
        $token = isset($body['claim_token']) && is_string($body['claim_token']) ? $body['claim_token'] : '';
        $name = cleanName(isset($body['name']) && is_string($body['name']) ? $body['name'] : '');

        if ($entryId === false || $entryId <= 0 || $token === '' || $name === '') {
            fail('A score entry, its claim token and a name are required.');
        }

        $stmt = $pdo->prepare('SELECT id, score, claim_token_hash, created_at FROM scores WHERE id = ?');
        $stmt->execute([$entryId]);
        $entry = $stmt->fetch();

        if ($entry === false || !hash_equals((string) $entry['claim_token_hash'], hash('sha256', $token))) {
            fail('This score can no longer be claimed.', 404);
        }

        $update = $pdo->prepare('UPDATE scores SET name = ? WHERE id = ?');
        $update->execute([$name, $entryId]);

        dropWeakerSameNameScores($pdo, $name, (int) $entry['score'], $entryId);

        sendJson([
            'ok' => true,
            'entry_id' => (int) $entry['id'],
            'name' => $name,
            'score' => (int) $entry['score'],
            'periods' => allBoards($pdo, time()),
        ]);
    }

    // Submit a new score (unnamed until/unless the player claims it).
    $score = filter_var($body['score'] ?? null, FILTER_VALIDATE_INT);
    if ($score === false || $score <= 0 || $score > MAX_SCORE) {
        fail('A positive score is required.');
    }

    $ipHash = clientIpHash();
    $stmt = $pdo->prepare('SELECT COUNT(*) FROM scores WHERE ip_hash = ? AND created_at >= ?');
    $stmt->execute([$ipHash, $now - 60]);
    if ((int) $stmt->fetchColumn() >= 10) {
        fail('Too many score submissions. Please wait a moment.', 429);
    }

    $won = wonPeriods($pdo, $score, $now);
    if ($won === []) {
        sendJson([
            'ok' => true,
            'qualified' => false,
            'periods' => allBoards($pdo, $now),
        ]);
    }

    // A remembered name posts the score straight onto the board; without one
    // it stays an unnamed pending entry until the player claims it by name.
    $name = isset($body['name']) && is_string($body['name']) ? cleanName($body['name']) : '';
    $named = $name !== '';

    $token = bin2hex(random_bytes(24));
    $stmt = $pdo->prepare(
        'INSERT INTO scores (name, score, claim_token_hash, ip_hash, created_at)
         VALUES (?, ?, ?, ?, ?)'
    );
    $stmt->execute([$named ? $name : null, $score, hash('sha256', $token), $ipHash, $now]);
    $entryId = (int) $pdo->lastInsertId();

    if ($named) {
        dropWeakerSameNameScores($pdo, $name, $score, $entryId);
    }

    sendJson([
        'ok' => true,
        'qualified' => true,
        'entry_id' => $entryId,
        'claim_token' => $token,
        'score' => $score,
        'name' => $named ? $name : null,
        'won' => $won,
        'periods' => allBoards($pdo, $now),
    ]);
} catch (Throwable $e) {
    error_log('RingSpinner scores: ' . $e->getMessage());
    fail('High scores are unavailable right now.', 500);
}

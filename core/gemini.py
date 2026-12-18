"""Appels à l'API Gemini, partagés par l'assistant et la lecture des pièces.

Le modèle se règle avec GEMINI_MODEL. S'il n'existe plus (Google retire régulièrement des
modèles), on choisit automatiquement un modèle « flash » disponible pour la clé, et on le garde
en cache. La clé passe dans l'en-tête x-goog-api-key, jamais dans l'URL ni dans les logs.
"""
import json
import logging
import re
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger(__name__)
API = 'https://generativelanguage.googleapis.com/v1beta'
CACHE_KEY = 'gemini:model'
MODELS_KEY = 'gemini:models'
RETRYABLE = (400, 404, 429, 500, 502, 503, 504)  # modèle retiré, saturé ou en panne


class GeminiError(Exception):
    def __init__(self, message, status=None, reason=''):
        super().__init__(message)
        self.status = status
        self.reason = reason or (f'HTTP_{status}' if status else 'UNREACHABLE')


def _request(url, api_key, payload=None, timeout=30):
    data = json.dumps(payload, ensure_ascii=False).encode('utf-8') if payload is not None else None
    request = urllib.request.Request(url, data=data, method='POST' if data else 'GET',
                                     headers={'Content-Type': 'application/json', 'x-goog-api-key': api_key})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode('utf-8'))
    except urllib.error.HTTPError as error:
        try:
            detail = json.loads(error.read().decode('utf-8')).get('error', {}).get('message', '')
        except Exception:  # noqa: BLE001 - on veut seulement un message lisible
            detail = ''
        logger.warning('Gemini HTTP %s : %s', error.code, detail[:300])
        raise GeminiError(detail or f'HTTP {error.code}', status=error.code) from error
    except (urllib.error.URLError, TimeoutError, OSError, UnicodeDecodeError, json.JSONDecodeError) as error:
        logger.warning('Gemini injoignable : %s', error)
        raise GeminiError(str(error)) from error


def _version(name):
    match = re.search(r'gemini-(\d+(?:\.\d+)?)', name)
    return float(match.group(1)) if match else 0.0


def rank_models(models):
    """Modèles Gemini utilisables, du meilleur au moins bon : flash stable récent d'abord,
    puis flash-lite (rapide, rarement saturé), les autres en dernier."""
    candidates = []
    for model in models:
        name = model.get('name', '').removeprefix('models/')
        if 'generateContent' not in model.get('supportedGenerationMethods', []):
            continue
        if not name.startswith('gemini-') or any(w in name for w in ('image', 'tts', 'audio', 'live', 'embedding')):
            continue
        score = (
            'flash' in name and 'lite' not in name,  # rapide et bon marché, sans être trop limité
            'flash' in name,                         # flash-lite : bon plan B
            'preview' not in name and 'exp' not in name,  # stable
            _version(name),
            'latest' in name,
        )
        candidates.append((score, name))
    return [name for _, name in sorted(candidates, reverse=True)]


def pick_model(models):
    ranked = rank_models(models)
    return ranked[0] if ranked else None


def _ranked_models(api_key):
    ranked = cache.get(MODELS_KEY)
    if ranked is None:
        data = _request(f'{API}/models?pageSize=200', api_key, timeout=10)
        ranked = rank_models(data.get('models', []))
        cache.set(MODELS_KEY, ranked, 60 * 60 * 12)
    return ranked


def _available_model(api_key):
    model = cache.get(CACHE_KEY)
    if model:
        return model
    ranked = _ranked_models(api_key)
    if not ranked:
        raise GeminiError('Aucun modèle Gemini disponible pour cette clé.')
    logger.warning('Modèle Gemini choisi automatiquement : %s', ranked[0])
    cache.set(CACHE_KEY, ranked[0], 60 * 60 * 12)
    return ranked[0]


def _text(result):
    for candidate in result.get('candidates', []):
        for part in candidate.get('content', {}).get('parts', []):
            if part.get('text') and not part.get('thought'):
                return part['text']
    reasons = [c.get('finishReason', '') for c in result.get('candidates', [])]
    blocked = (result.get('promptFeedback') or {}).get('blockReason', '')
    reason = blocked or ','.join(r for r in reasons if r) or 'EMPTY'
    logger.warning('Gemini sans texte : %s', reason)
    raise GeminiError(f'Réponse vide du modèle ({reason}).', reason=reason)


def thinking_config(model):
    """Réflexion au minimum : pour un chat ou une lecture de pièce, elle ne fait que ralentir."""
    if re.search(r'gemini-(3|[4-9])', model):
        return {'thinkingLevel': 'low'}
    if 'gemini-2.5' in model:
        # 2.5 Pro ne peut pas couper la réflexion : on la limite.
        return {'thinkingBudget': 128 if 'pro' in model else 0}
    return None


def _with_thinking(payload, model):
    config = thinking_config(model)
    if not config:
        return payload
    generation = dict(payload.get('generationConfig') or {})
    generation.setdefault('thinkingConfig', config)
    return {**payload, 'generationConfig': generation}


def generate_json(payload, timeout=20, budget=50):
    """Envoie generateContent et renvoie le JSON produit.

    Si le modèle est retiré, saturé (503/429) ou trop lent, on essaie automatiquement les autres
    modèles disponibles pour la clé, dans la limite de `budget` secondes au total.
    Le modèle qui a répondu est gardé en cache pour les appels suivants.
    """
    import time
    api_key = getattr(settings, 'GEMINI_API_KEY', '')
    if not api_key:
        raise GeminiError('not_configured')
    deadline = time.monotonic() + budget
    queue = [cache.get(CACHE_KEY) or getattr(settings, 'GEMINI_MODEL', '') or 'gemini-2.5-flash']
    tried, listed, last_error = [], False, None

    def call(name, seconds):
        url = f'{API}/models/{urllib.parse.quote(name, safe="")}:generateContent'
        try:
            return _request(url, api_key, _with_thinking(payload, name), seconds)
        except GeminiError as error:
            if error.status == 400 and 'think' in str(error).lower():  # réglage refusé par ce modèle
                return _request(url, api_key, payload, seconds)
            raise

    while queue:
        name = queue.pop(0)
        if name in tried:
            continue
        remaining = deadline - time.monotonic()
        if remaining < 4:
            break
        tried.append(name)
        try:
            result = call(name, min(timeout, remaining))
        except GeminiError as error:
            if error.status not in RETRYABLE and error.status is not None:
                raise  # 401/403 : clé refusée, inutile d'essayer un autre modèle
            last_error = error
            logger.warning('Gemini %s en échec (%s), essai d\'un autre modèle', name, error.reason)
            if cache.get(CACHE_KEY) == name:
                cache.delete(CACHE_KEY)
            if not listed:
                listed = True
                try:
                    queue += [m for m in _ranked_models(api_key) if m not in tried][:3]
                except GeminiError:
                    pass
            continue
        cache.set(CACHE_KEY, name, 60 * 60 * 12)
        try:
            return json.loads(_text(result))
        except json.JSONDecodeError as error:
            logger.warning('Gemini : JSON illisible')
            raise GeminiError('Réponse illisible du modèle.', reason='BAD_JSON') from error
    error = last_error or GeminiError('timed out', reason='TIMEOUT')
    error.tried = tried  # pour le diagnostic : modèles essayés
    raise error

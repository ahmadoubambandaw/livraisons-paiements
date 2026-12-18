"""Lecture automatique des pièces d'un livreur (CNI, permis, carte grise, assurance) avec Gemini.

On envoie la photo (recto, et verso s'il existe) et on récupère les informations utiles pour
pré-remplir le formulaire d'inscription. Rien n'est enregistré ici : le livreur vérifie et
corrige les champs, puis envoie sa demande comme d'habitude.
"""
import base64
import datetime
import json
import re
import urllib.error
import urllib.parse
import urllib.request

from django.conf import settings

KINDS = {
    'cni': "carte nationale d'identité sénégalaise (CEDEAO)",
    'permis': 'permis de conduire',
    'carte_grise': "carte grise (certificat d'immatriculation) d'un véhicule",
    'assurance': "attestation ou carte d'assurance automobile",
}

INSTRUCTIONS = """Tu lis la photo d'une pièce officielle sénégalaise : {label}.
Renvoie uniquement les informations réellement lisibles sur l'image ; laisse une chaîne vide sinon.
N'invente jamais une valeur.
- number : {number_hint}
- expires_on : date de fin de validité au format AAAA-MM-JJ (vide si absente).
- first_name, last_name : prénom(s) et nom du titulaire (CNI et permis seulement).
- matricule : numéro d'immatriculation du véhicule, ex. DK-1234-AB (carte grise et assurance seulement).
- readable : false si l'image n'est pas une pièce de ce type ou est illisible."""

NUMBER_HINTS = {
    'cni': "numéro d'identification nationale (NIN) ou numéro de la carte, sans espaces superflus",
    'permis': 'numéro du permis de conduire',
    'carte_grise': 'numéro de la carte grise (pas l\'immatriculation)',
    'assurance': 'numéro de police d\'assurance',
}

RESPONSE_SCHEMA = {
    'type': 'OBJECT',
    'properties': {
        'readable': {'type': 'BOOLEAN'},
        'number': {'type': 'STRING'},
        'expires_on': {'type': 'STRING'},
        'first_name': {'type': 'STRING'},
        'last_name': {'type': 'STRING'},
        'matricule': {'type': 'STRING'},
    },
    'required': ['readable', 'number', 'expires_on', 'first_name', 'last_name', 'matricule'],
}


class DocumentReadError(Exception):
    pass


def _image_part(upload):
    upload.seek(0)
    data = upload.read()
    upload.seek(0)
    mime = getattr(upload, 'content_type', '') or 'image/jpeg'
    if not mime.startswith('image/'):
        mime = 'image/jpeg'
    return {'inline_data': {'mime_type': mime, 'data': base64.b64encode(data).decode('ascii')}}


def _clean_text(value, max_length):
    value = re.sub(r'\s+', ' ', str(value or '')).strip()
    return value[:max_length]


def _clean_date(value):
    value = str(value or '').strip()
    try:
        return datetime.date.fromisoformat(value).isoformat()
    except ValueError:
        return ''


def clean_result(kind, output):
    """Ne garde que des valeurs propres et pertinentes pour ce type de pièce."""
    if not isinstance(output, dict) or not output.get('readable'):
        return {'readable': False}
    result = {'readable': True, 'number': _clean_text(output.get('number'), 60)}
    if kind in ('cni', 'permis', 'assurance'):
        result['expires_on'] = _clean_date(output.get('expires_on'))
    if kind in ('cni', 'permis'):
        result['first_name'] = _clean_text(output.get('first_name'), 150).title()
        result['last_name'] = _clean_text(output.get('last_name'), 150).upper()
    if kind in ('carte_grise', 'assurance'):
        result['matricule'] = _clean_text(output.get('matricule'), 30).upper()
    return result


def read_document(kind, front, back=None):
    api_key = getattr(settings, 'GEMINI_API_KEY', '')
    if not api_key:
        raise DocumentReadError('La lecture automatique des pièces n’est pas configurée.')
    model = getattr(settings, 'GEMINI_MODEL', 'gemini-2.5-flash')
    url = ('https://generativelanguage.googleapis.com/v1beta/models/'
           + urllib.parse.quote(model, safe='') + ':generateContent')
    parts = [{'text': INSTRUCTIONS.format(label=KINDS[kind], number_hint=NUMBER_HINTS[kind])},
             _image_part(front)]
    if back:
        parts.append({'text': 'Verso de la même pièce :'})
        parts.append(_image_part(back))
    payload = {
        'contents': [{'role': 'user', 'parts': parts}],
        'generationConfig': {'responseMimeType': 'application/json', 'responseSchema': RESPONSE_SCHEMA,
                             'temperature': 0, 'maxOutputTokens': 400},
    }
    request = urllib.request.Request(
        url, data=json.dumps(payload).encode('utf-8'), method='POST',
        headers={'Content-Type': 'application/json', 'x-goog-api-key': api_key})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            result = json.loads(response.read().decode('utf-8'))
        output = json.loads(result['candidates'][0]['content']['parts'][0]['text'])
    except (urllib.error.URLError, TimeoutError, OSError, UnicodeDecodeError, json.JSONDecodeError,
            KeyError, IndexError, TypeError) as error:
        raise DocumentReadError('La lecture automatique est momentanément indisponible.') from error
    return clean_result(kind, output)

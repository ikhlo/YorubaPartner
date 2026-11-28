# Yorùbá Partner

Une application web de conversation pour les élèves francophones de yoruba. Un partenaire vocal pose une question, écoute la réponse et relance sur ce que l’élève vient de dire. Six situations couvrent la présentation, les goûts, les reproches, l’appel en famille, le repas et le réconfort d’un proche.

## Depuis le navigateur

Ouvrir le lien HTTPS de la classe, saisir son code individuel et autoriser le micro. Après une question, six secondes de silence font apparaître la traduction française. Dix secondes de plus font passer à un autre sujet. Une séance peut être terminée à tout moment et se clôt après douze échanges.

Le bilan réunit les formulations proposées, les questions à réessayer et le vocabulaire. « Reprendre mes mots » démarre une conversation pour réemployer le vocabulaire relevé. L’historique est propre au compte, au navigateur et à l’adresse de l’application. Sur un autre appareil ou après suppression des données du navigateur, ces bilans ne sont plus disponibles. L’élève choisit s’il souhaite conserver les extraits audio.

ElevenLabs reçoit les réponses audio pour la transcription et les phrases à vocaliser. OpenAI reçoit les échanges textuels pour les relances et le bilan. Les retours pédagogiques portent sur la transcription. La voix féminine Olufunmilola utilise le modèle Eleven v4 avec le code de langue `yo`.

## Développement sur Mac

Utiliser Node.js 24 et démarrer avec `node server.mjs`, puis ouvrir http://localhost:4173. Les variables peuvent être fournies dans l’environnement ou dans un fichier privé `.env.local` à la racine.

| Variable | Utilisation |
| --- | --- |
| `OPENAI_API_KEY` | Dialogue et bilan |
| `ELEVENLABS_API_KEY` | Synthèse et transcription |
| `ELEVENLABS_CLI` | Chemin du CLI authentifié si la clé ElevenLabs est absente en local |
| `ELEVENLABS_VOICE_ID` | Remplacement facultatif de la voix |

Exécuter `node --test` pour les tests. Les tests audio nécessitent ffmpeg dans le PATH.

## Pilote de classe en HTTPS

Le serveur accepte une origine publique exacte via `PILOT_ORIGIN`, par exemple `https://yoruba.example.org`. Le proxy HTTPS doit préserver l’en-tête Host public. Le serveur utilise SQLite pour les invitations, les sessions de connexion et les quotas. Utiliser une seule instance avec un disque persistant. Le pilote nécessite ffmpeg. Sur ce Mac, un tunnel HTTPS peut cibler un serveur lié à 127.0.0.1. Avec cette configuration, `PILOT_ELEVENLABS_CLI=1` permet de conserver l’authentification ElevenLabs du CLI sur le Mac. Le Mac et le tunnel doivent rester en ligne.

Pour un hébergement permanent, construire le Dockerfile puis monter un volume à `/data`. Configurer les clés API côté hébergeur. Remplacer le domaine d’exemple par celui du pilote.

```sh
docker build -t yoruba-partner .
docker volume create yoruba-data
docker run -d --name yoruba-partner --restart unless-stopped \
  -p 127.0.0.1:4183:4173 -v yoruba-data:/data \
  -e PILOT_ORIGIN=https://yoruba.example.org \
  -e OPENAI_API_KEY -e ELEVENLABS_API_KEY yoruba-partner
```

Placer le proxy HTTPS devant le port 4183. Tester `/healthz`, puis la page de connexion dans un navigateur privé. Pour mettre à jour ou revenir à une image précédente, remplacer le conteneur en rattachant le même volume.

### Invitations

```sh
docker exec yoruba-partner node pilot-admin.mjs create "élève 01"
docker exec yoruba-partner node pilot-admin.mjs list
docker exec yoruba-partner node pilot-admin.mjs revoke IDENTIFIANT
```

Sur Mac hors Docker, les mêmes commandes Node utilisent la variable `PILOT_DB` du serveur. La création affiche le code une fois. Remettre à chaque élève son propre code. Une invitation est valable trente jours, avec un plafond cumulé de vingt minutes de réponses audio, 40 000 caractères de synthèse et 500 appels aux fournisseurs. La session de connexion dure jusqu’à sept jours. La révocation coupe aussi les connexions déjà ouvertes.

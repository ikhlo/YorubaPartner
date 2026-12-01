# Yorùbá Partner

Une application web de conversation pour les élèves francophones de yoruba. Un partenaire vocal pose une question, écoute la réponse et relance sur ce que l’élève vient de dire. Six situations couvrent la présentation, les goûts, les reproches, l’appel en famille, le repas et le réconfort d’un proche.

## Depuis le navigateur

Ouvrir le lien HTTPS de la classe, saisir son code individuel et autoriser le micro. Après une question, six secondes de silence font apparaître la traduction française. Dix secondes de plus font passer à un autre sujet. Une séance peut être terminée à tout moment et se clôt après douze échanges.

Le bilan réunit les formulations proposées, les questions à réessayer et le vocabulaire. « Reprendre mes mots » démarre une conversation pour réemployer le vocabulaire relevé. L’historique est propre au compte, au navigateur et à l’adresse de l’application. Sur un autre appareil ou après suppression des données du navigateur, ces bilans ne sont plus disponibles. L’élève choisit s’il souhaite conserver les extraits audio.

ElevenLabs reçoit les réponses audio pour la transcription et les phrases à vocaliser. OpenAI reçoit les échanges textuels pour les relances et le bilan. Les retours pédagogiques portent sur la transcription. Folashade utilise la voix féminine Olufunmilola avec le code de langue `yo`. Les répliques sont diffusées avec Eleven v4 Turbo. La réécoute à partir d’un texte utilise Eleven v4. Les repères de prononciation décrivent le modèle oral en s’appuyant sur la transcription pour le contexte.

## Développement sur Mac

Utiliser Node.js 24, installer les dépendances avec `npm ci`, puis démarrer avec `node server.mjs`, puis ouvrir http://localhost:4173. Les variables peuvent être fournies dans l’environnement ou dans un fichier privé `.env.local` à la racine.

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
  -e PILOT_LLM_CALL_LIMIT=60 -e PILOT_ELEVENLABS_CREDIT_LIMIT=10900 \
  -e OPENAI_API_KEY -e ELEVENLABS_API_KEY yoruba-partner
```

Placer le proxy HTTPS devant le port 4183. Tester `/healthz`, puis la page de connexion dans un navigateur privé. Pour mettre à jour ou revenir à une image précédente, remplacer le conteneur en rattachant le même volume.

### Invitations

```sh
docker exec yoruba-partner node pilot-admin.mjs create "élève 01"
docker exec yoruba-partner node pilot-admin.mjs list
docker exec yoruba-partner node pilot-admin.mjs revoke IDENTIFIANT
```

Sur Mac hors Docker, les mêmes commandes Node utilisent la variable `PILOT_DB` du serveur. La création affiche le code une fois. Remettre à chaque élève son propre code. Une invitation est valable quinze jours à partir de sa création, avec un plafond cumulé de vingt minutes de réponses audio, 40 000 caractères de synthèse et 500 appels aux fournisseurs. Le code est réutilisable sur plusieurs appareils pendant cette fenêtre. Les sessions se terminent au plus tard à l’expiration du code. La révocation coupe aussi les connexions déjà ouvertes.

## Vercel

Le point d’entrée `api/index.mjs` utilise le serveur Node.js et un binaire ffmpeg Linux. PostgreSQL conserve les invitations, les sessions et les réservations de crédits entre les déploiements.

| Variable de production | Usage |
| --- | --- |
| `PILOT_DATABASE_URL` ou `DATABASE_URL` | URL PostgreSQL dédiée à l’application, de préférence avec un pool de connexions |
| `ELEVENLABS_API_KEY` | Secret serveur pour la transcription, la synthèse et, si la réserve est activée, la lecture du solde de l’abonnement |
| `PILOT_ELEVENLABS_CREDIT_LIMIT` | Budget cumulé de la classe en crédits estimés, fixé à 10 900 pour le pilote |
| `PILOT_ELEVENLABS_RESERVE` | Solde à préserver sur le compte, fixé à 16 500. Chaque appel audio consulte le solde avant de démarrer |
| `PILOT_LLM_CALL_LIMIT` | Budget total de la classe en appels de dialogue et de bilan, fixé à 60 |
| `PILOT_ADMIN_ACCOUNT_ID` | Identifiant de l’invitation personnelle habilitée à ouvrir `/admin`, visible avec `node pilot-admin.mjs list` |
| `PILOT_ORIGIN` | Origine HTTPS canonique si différente de celle fournie par Vercel |

GPT-6 Luna génère les relances avec un effort de raisonnement désactivé et les bilans avec un effort faible. Sur Vercel, fournir `OPENAI_API_KEY` comme secret serveur pour la facturation directe. Sans clé, le serveur utilise AI Gateway et l’identité OIDC du projet si cette option est activée sur le compte Vercel. L’hébergement utilise les quotas du projet Vercel. Les plafonds pédagogiques ne se renouvellent pas automatiquement. Les appels échoués après réservation peuvent consommer une partie du budget applicatif. La réserve du compte dépend du solde communiqué par ElevenLabs et des autres applications qui peuvent l’utiliser simultanément.

Chaque code dispose d’un maximum cumulé de 1 170 crédits audio estimés et de 4 appels OpenAI, avec le dernier appel réservé à un bilan. Le quota inclut la consommation attribuée au code depuis le début du suivi dans le tableau de bord. Une séance dure jusqu’à deux minutes ou trois échanges. La transcription reçoit la réponse avec une courte amorce audio pour conserver le début de la phrase.

Pour transférer l’ancien pilote, arrêter le serveur de classe SQLite, puis exécuter `node pilot-migrate.mjs` avec `PILOT_DB` et l’URL PostgreSQL. La migration copie les empreintes des codes sans écrire les codes en clair. Elle est relançable et ramène les anciennes invitations à quinze jours depuis leur création. Pour administrer ces invitations après migration, utiliser `node pilot-admin.mjs list`, `create` ou `revoke` avec la même URL PostgreSQL. L’historique IndexedDB reste sur son domaine d’origine.

Le tableau de bord est accessible en lecture seule depuis l’accueil du compte désigné par `PILOT_ADMIN_ACCOUNT_ID`. Le code personnel reste soumis à sa validité. Pour transférer l’accès après expiration, créer une invitation personnelle puis configurer son identifiant sur l’hébergeur et redéployer. L’administration affiche des compteurs et des dates. L’historique des séances reste stocké dans le navigateur.

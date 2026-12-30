export default {
  common: {
    appName: 'SpheroSeg',
    loading: 'Chargement...',
    save: 'Enregistrer',
    cancel: 'Annuler',
    apply: 'Appliquer',
    dismiss: 'Fermer',
    delete: 'Supprimer',
    edit: 'Modifier',
    actions: 'Actions',
    show: 'Afficher',
    hide: 'Masquer',
    create: 'Créer',
    search: 'Rechercher',
    error: 'Erreur',
    success: 'Succès',
    back: 'Retour',
    signIn: 'Se connecter',
    signUp: "S'inscrire",
    signOut: 'Se déconnecter',
    settings: 'Paramètres',
    profile: 'Profil',
    dashboard: 'Tableau de bord',
    project: 'Projet',
    projects: 'Projets',
    polygon: 'Polygone',
    newProject: 'Nouveau projet',
    upload: 'Télécharger',
    uploadImages: 'Télécharger des images',
    recentAnalyses: 'Analyses récentes',
    noProjects: 'Aucun projet trouvé',
    noImages: 'Aucune image trouvée',
    createYourFirst: 'Créez votre premier projet pour commencer',
    tryAgain: 'Réessayer',
    cancelling: 'Annulation...',
    deleting: 'Suppression...',
    retry: 'Réessayer',
    retrying: 'Nouvelle tentative...',
    retryAttempt: 'Tentative {{attempt}} sur {{max}}',
    retryingIn: 'Nouvelle tentative dans {{seconds}} secondes...',
    nextRetryIn: 'Prochaine tentative dans {{seconds}}s',
    operationFailed: 'Opération échouée',
    unexpectedError: "Une erreur inattendue s'est produite",
    failedToLoad: 'Échec du chargement',
    loadingFailed: 'Chargement échoué. Veuillez réessayer.',
    networkError: 'Erreur réseau. Veuillez vérifier votre connexion.',
    refreshPage: 'Actualiser la page',
    tryAgainLater: 'Veuillez réessayer plus tard',
    email: 'Email',
    password: 'Mot de passe',
    name: 'Nom',
    description: 'Description',
    date: 'Date',
    status: 'Statut',
    images: 'Images',
    image: 'Image',
    projectName: 'Nom du projet',
    projectDescription: 'Description du projet',
    theme: 'Thème',
    language: 'Langue',
    light: 'Clair',
    dark: 'Sombre',
    system: 'Système',
    account: 'Compte',
    notifications: 'Notifications',
    passwordConfirm: 'Confirmer le mot de passe',
    manageAccount: 'Gérer votre compte',
    documentation: 'Documentation',
    changePassword: 'Changer le mot de passe',
    deleteAccount: 'Supprimer le compte',
    termsOfService: 'Conditions de service',
    privacyPolicy: 'Politique de confidentialité',
    createAccount: 'Créer un compte',
    signInToAccount: 'Connectez-vous à votre compte',
    sort: 'Trier',
    no_preview: 'Aucun aperçu',
    openMenu: 'Ouvrir le menu',
    logOut: 'Se déconnecter',
    pageNotFound: 'Oups ! Page introuvable',
    returnToHome: "Retour à l'accueil",
    next: 'Suivant',
    copy: 'Copier',
    noImage: 'Aucune image',
    untitledImage: 'Image sans titre',
    rename: 'Renommer',
    getStarted: 'Commencer',
    learnMore: 'En savoir plus',
    close: 'Fermer',
    redirectingToDashboard: 'Redirection vers le tableau de bord...',
  },
  landing: {
    hero: {
      eyebrow:
        "Segmentation d'images biomédicales · ÚTIA, Académie tchèque des sciences",
      title: 'La segmentation pour chaque échantillon que vous imagez.',
      subtitle:
        "Sphéroïdes et leur désintégration, plaies de test de rayure, morphologie des spermatozoïdes, filaments de microtubules, microcapsules, neurones et leurs prolongements : un modèle entraîné pour chaque type, un seul éditeur pour tous, et des exports qu'ImageJ, COCO et YOLO comprennent déjà.",
      getStarted: 'Commencer',
      learnMore: 'Voir ce que la plateforme traite',
      backupNoticeTitle: 'Conservez votre propre copie de vos images.',
      backupNotice:
        'Les fichiers d’images téléversés ne sont pas sauvegardés. Votre compte, vos projets et les résultats de segmentation le sont chaque jour.',
    },
    specimens: {
      trayLabel: 'Choisissez un échantillon',
      spheroid: {
        label: 'Sphéroïde',
        detail:
          "Fond clair, 2048 × 2048. Un sphéroïde tumoral, détouré en rouge par HRNet : exactement le contour que l'éditeur vous propose de corriger.",
        alt: "Micrographie en fond clair d'un sphéroïde tumoral, son contour de segmentation tracé en rouge.",
      },
      disintegration: {
        label: 'Sphéroïde en désintégration',
        detail:
          "Fond clair, 2048 × 2048, 48 heures après le début d'un test de désintégration. Le cœur dense est en vert, chaque cellule qui s'en est détachée en rouge. La fraction hors noyau et l'indice de désintégration se calculent exactement à partir de cette séparation.",
        alt: "Micrographie en fond clair d'un sphéroïde en train de se désintégrer, son cœur dense détouré en vert et chaque cellule détachée en rouge.",
      },
      wound: {
        label: 'Plaie de test de rayure',
        detail:
          'Test de rayure, 2048 × 2048. La plaie ouverte est la limite rouge ; les îlots de cellules à l’intérieur sont en bleu et sont soustraits de la surface de la plaie.',
        alt: "Micrographie de test de rayure : la plaie ouverte détourée en rouge et quatre îlots de cellules à l'intérieur détourés en bleu.",
      },
      sperm: {
        label: 'Morphologie des spermatozoïdes',
        detail:
          'Fond clair, 1360 × 1024. Chaque cellule est tracée par trois polylignes plutôt que par une seule forme — tête en vert, pièce intermédiaire en ambre, flagelle en cyan — pour que chaque segment se mesure séparément.',
        alt: 'Micrographie en fond clair de deux spermatozoïdes, chacun tracé par trois polylignes colorées : tête verte, pièce intermédiaire ambre, flagelle cyan.',
      },
      microtubule: {
        label: 'Filaments de microtubules',
        detail:
          "Série temporelle en IRM, image 30. Chaque filament reçoit sa propre ligne centrale et sa couleur vient de l'identifiant de trajectoire, qu'il conserve sur toute l'acquisition : le kymographe suit donc un filament précis, et non le plus proche du moment.",
        alt: 'Micrographie de microtubules en contraste de réflexion interférentielle, chaque filament tracé par une ligne centrale de sa propre couleur.',
      },
      microcapsule: {
        label: 'Microcapsules',
        detail:
          "Fond clair, 1280 × 1024. Deux capsules entières sont détourées en rouge : ce sont celles qui reçoivent une surface, un périmètre et une compacité. Les capsules que le bord de l'image coupe n'ont pas de contour rouge ; le modèle les signale et les statistiques les écartent.",
        alt: "Micrographie en fond clair de microcapsules : les deux capsules entières détourées en rouge, celles coupées par le bord de l'image sans contour.",
      },
      neurite: {
        label: 'Neurites et somas',
        detail:
          "Fluorescence confocale, canal tubuline : une vignette de 1400 × 1400 issue d'une image de 6657 × 6664. Chaque neurone est scindé en deux : le corps cellulaire en magenta, chacun de ses prolongements en cyan, si bien que le nombre de somas et la longueur des prolongements se mesurent séparément, et non comme une seule tache.",
        alt: 'Micrographie de fluorescence confocale de neurones en culture, chaque corps cellulaire détouré en magenta et les prolongements qui en partent détourés en cyan.',
      },
    },
    about: {
      badge: 'Qui la développe',
      title: "D'où vient la plateforme",
      developedByIntro: 'Notre plateforme a été développée par Ing.',
      developerName: 'Michal Průšek',
      developedByRest:
        ", doctorant à la Faculté des Sciences Nucléaires et d'Ingénierie Physique (FJFI) de l'Université Technique Tchèque de Prague et chercheur à l'Institut de théorie de l'information et d'automatisation de l'Académie tchèque des sciences (ÚTIA), sous la direction d'Ing. Adam Novozámský, Ph.D., et du Prof. Ing. Filip Šroubek, Ph.D., DSc.",
      description2:
        "Ce projet est une collaboration avec le groupe d'Ing. Silvie Rimpelová, Ph.D. de l'Institut de Biochimie et de Microbiologie de l'UCT Prague (VŠCHT Praha).",
      description3:
        "Tout a commencé par les sphéroïdes tumoraux, puis la plateforme a grandi avec les expériences que nos collaborateurs nous ont apportées : tests de désintégration, plaies de test de rayure, morphologie des spermatozoïdes, séries temporelles de microtubules, microcapsules et neurones en culture. Chaque type d'échantillon a son modèle entraîné, ses métriques et son export — et derrière eux, un seul éditeur.",
      contactText: 'Pour toute demande, veuillez nous contacter à',
      supportText:
        'Si vous souhaitez soutenir le projet financièrement, écrivez-moi à',
    },
    citation: {
      badge: 'Citation',
      title: 'Comment citer SpheroSeg',
      intro:
        'Si SpheroSeg a contribué à vos recherches, merci de le citer. La référence dépend du module utilisé : choisissez-le ci-dessous :',
      copyBibtex: 'Copier le BibTeX',
      copied: 'BibTeX copié dans le presse-papiers',
      copyFailed:
        'Échec de la copie. Sélectionnez le texte et copiez-le manuellement.',
      modulesLabel: 'Module',
      otherModule: 'Autre module / SpheroSeg dans son ensemble',
      notes: {
        dinov3:
          'Ces poids sont une œuvre dérivée de DINOv3 et sont distribués sous la licence DINOv3 : si vous publiez des résultats obtenus avec eux, mentionnez l’utilisation de DINOv3.',
      },
    },
    acknowledgments: {
      badge: 'Remerciements',
      title: 'Remerciements particuliers',
      lukasIntro: 'Nous remercions',
      lukasName: 'Lukáš Veškrna',
      lukasContribution:
        'pour avoir contribué le module complet de segmentation de cicatrisation des plaies à cette plateforme.',
      visitPage: 'Visiter la page',
      // Heading only: the e-INFRA CZ formula itself is shown in English
      // in every locale (src/lib/einfraAcknowledgement.ts).
      computeLabel: 'Ressources de calcul',
    },
    cta: {
      title: 'Apportez vos propres images.',
      subtitle:
        "Créez un projet, choisissez le type d'échantillon et téléversez une série. Le modèle tourne sur GPU et le résultat s'ouvre directement dans l'éditeur, prêt à être corrigé.",
      cardDescription: "L'inscription est ouverte — aucune invitation requise",
      createAccount: 'Créer votre compte',
    },
    features: {
      badge: 'Ce qu’elle fait',
      title: "Un seul éditeur, quel que soit ce qu'il y a sur la lame",
      subtitle:
        "Chaque type d'échantillon a son modèle et ses métriques. Tout le reste — édition, suivi, export — suit le même flux de travail.",
      cards: {
        models: {
          title: "Un modèle par type d'échantillon",
          description:
            "Vous choisissez le type d'échantillon à la création du projet et seuls les modèles adaptés vous sont proposés. Les sphéroïdes en comptent cinq à eux seuls, du U-Net à 200 ms au goulot d'étranglement Mamba pour les images venant d'un microscope inconnu.",
        },
        stacks: {
          title: 'Séries temporelles et piles, pas seulement des images fixes',
          description:
            'MP4, AVI, MOV, MKV et WebM, TIFF multipage et Nikon ND2 se téléversent comme un seul élément et se déplient en images. Les acquisitions multicanaux conservent leurs canaux, et vous décidez duquel le modèle lit.',
        },
        tracking: {
          title: "Une identité qui survit au curseur d'images",
          description:
            "Les microtubules sont appariés d'une image à la suivante par la géométrie des courbes : un filament garde donc son identifiant et sa couleur sur toute l'acquisition, et le kymographe mesure ce filament-là, pas le plus proche du moment.",
        },
        corrections: {
          title: 'Corrigez tout à la main',
          description:
            'Déplacez des sommets, coupez en deux un objet fusionné, ajoutez des points le long d’un contour, joignez deux polylignes, changez une classe. Les modifications sont enregistrées avec l’image, pas seulement dans le navigateur.',
        },
        measurements: {
          title: "Des chiffres, dans des fichiers que d'autres outils ouvrent",
          description:
            'Surface, périmètre, diamètre de Feret, longueur de polyligne et intensité par canal, exportés en XLSX aux côtés de COCO, YOLO, jeux de ROI ImageJ et annotations CVAT.',
        },
        batch: {
          title: 'Dimensionné pour une expérience entière',
          description:
            "Des lots de 10 000 images tournent sur GPU, et la file d'attente rétrograde celui qu'elle vient de servir : une série de 600 images ne bloque donc pas tout le monde.",
        },
      },
    },
  },
  dashboard: {
    manageProjects: 'Gérez vos projets de recherche et analyses',
    projectGallery: 'Galerie de projets',
    projectGalleryDescription:
      'Parcourez et gérez tous vos projets de segmentation',
    statsOverview: 'Aperçu des statistiques',
    totalProjects: 'Total des projets',
    activeProjects: 'Projets actifs',
    totalImages: 'Total des images',
    totalAnalyses: 'Total des analyses',
    lastUpdated: 'Dernière mise à jour',
    noProjectsDescription:
      "Vous n'avez pas encore créé de projets. Créez votre premier projet pour commencer.",
    noImagesDescription: 'Téléchargez des images pour commencer',
    searchProjectsPlaceholder: 'Rechercher des projets et des dossiers…',
    searchResults:
      '{{count}} résultat(s) pour « {{query}} » dans tous les dossiers',
    searchNoResults: 'Aucun nom ne correspond, dans aucun dossier.',
    clearSearch: 'Effacer la recherche',
    searchImagesPlaceholder: 'Rechercher des images par nom...',
    sortBy: 'Trier par',
    name: 'Nom',
    lastChange: 'Dernière modification',
    status: 'Statut',
    stats: {
      totalProjects: 'Total des projets',
      totalProjectsDesc: 'Études actives',
      processedImages: 'Images traitées',
      processedImagesDesc: 'Segmentées avec succès',
      uploadedToday: "Téléchargées aujourd'hui",
      uploadedTodayDesc: 'Images de microscopie',
      storageUsed: 'Stockage utilisé',
      totalSpaceUsed: 'Espace total utilisé',
      averagePerImage: '~{{size}} Mo par image',
      loadFailed:
        'Impossible de charger les statistiques. Rechargez la page pour réessayer.',
    },
    completed: 'Terminé',
    processing: 'Traitement en cours',
    pending: 'En attente',
    failed: 'Échoué',
    storageUsed: 'Stockage Utilisé',
  },
  projects: {
    createProject: 'Créer un nouveau projet',
    createProjectDesc:
      'Ajoutez un nouveau projet pour organiser vos images de microscopie et vos analyses.',
    projectType: 'Type de projet',
    selectProjectType: 'Sélectionnez un type de projet…',
    renameProject: 'Renommer le projet',
    projectRenamed: 'Projet renommé',
    projectRenameFailed: 'Impossible de renommer le projet',
    projectTypeUpdated: 'Type de projet mis à jour',
    failedToUpdateProject: 'Impossible de mettre à jour le projet',
    changeProjectType: 'Changer le type de projet',
    pixelSize: 'Taille de pixel (µm/px)',
    pixelSizeUnset: 'non définie',
    pixelSizeHint:
      "Les images entre 0,64 et 2,56 µm/px sont rééchantillonnées aux 1,28 µm/px auxquels le modèle de désintégration des sphéroïdes a été validé ; les autres sont segmentées telles qu'envoyées, et les images 2048 × 2048 à 1,28 µm/px n'ont besoin de rien. S'applique aux nouvelles segmentations.",
    pixelSizeHintFilopodia:
      "MEDUSA rééchantillonne chaque image à 0,0968 µm/px, l'échelle d'entraînement. Si le TIFF du film indique la taille de pixel, elle est utilisée pour chaque image ; cette valeur sert de secours. Les images sans taille de pixel ne sont pas segmentées.",
    pixelSizeInvalid:
      'Saisissez une taille de pixel entre {{min}} et {{max}} µm/px, ou laissez le champ vide.',
    pixelSizeUpdated:
      "Taille de pixel enregistrée ; elle s'applique aux nouvelles segmentations",
    pixelSizeUpdateFailed: "Impossible d'enregistrer la taille de pixel",
    typeChangeSegmentationsWarning:
      '{{count}} segmentations existantes peuvent ne plus correspondre au format d\'export "{{type}}". Re-segmentez pour mettre à jour les métriques.',
    verified: 'Vérifié',
    toggleVerified: 'Basculer la vérification',
    projectVerified: 'Projet marqué comme vérifié',
    projectUnverified: 'La vérification du projet a été supprimée',
    failedToUpdateVerified:
      'Impossible de mettre à jour le statut de vérification',
    types: {
      spheroid: 'Sphéroïdes (standard)',
      spheroid_invasive: 'Sphéroïdes désintégrés',
      wound: 'Cicatrisation des plaies',
      sperm: 'Spermatozoïdes',
      microtubules: 'Microtubules',
      microcapsule: 'Microcapsules',
      neurite: 'Neurites et somas',
      filopodia: 'MEDUSA',
    },
    projectNamePlaceholder: 'ex. : Cellules HeLa, plaque 3',
    projectDescPlaceholder: 'ex. : Criblage de résistance, cinétique 48 h',
    creatingProject: 'Création...',
    duplicateProject: 'Dupliquer',
    shareProject: 'Partager',
    deleteProject: 'Supprimer',
    openProject: 'Ouvrir le projet',
    confirmDelete: 'Êtes-vous sûr de vouloir supprimer ce projet ?',
    projectCreated: 'Projet créé avec succès',
    projectDeleted: 'Projet supprimé avec succès',
    viewProject: 'Voir le projet',
    projectImages: 'Images du projet',
    projectSelection: 'Sélection de projet',
    selectProject: 'Sélectionner un projet',
    imageDeleted: 'Image supprimée avec succès',
    deleteImageError: "Échec de la suppression de l'image",
    deleteImageFailed: "Suppression de l'image échouée",
    imagesQueuedForSegmentation:
      '{{count}} images ajoutées à la file de segmentation',
    imageQueuedForResegmentation:
      'Image ajoutée à la file pour re-segmentation',
    errorAddingToQueue: "Erreur lors de l'ajout à la file",
    imageAlreadyProcessing: "L'image est déjà en cours de traitement",
    processImageFailed: "Échec du traitement de l'image",
    selected: '{{count}} sélectionnés',
    deleteSelected: 'Supprimer la sélection',
    segmentationCompleted: "Segmentation terminée pour l'image",
    segmentationFailed: 'Échec de la segmentation',
    segmentationStarted: 'La segmentation a commencé',
    segmentationCompleteWithCount:
      'Segmentation terminée ! {{count}} objets trouvés',
    failedToLoadProjects: 'Échec du chargement des projets',
    projectNameRequired: 'Veuillez saisir un nom de projet',
    mustBeLoggedIn: 'Vous devez être connecté pour créer un projet',
    failedToCreateProject: 'Échec de la création du projet',
    serverResponseInvalid: 'La réponse du serveur était invalide',
    projectCreatedDesc: '"{{name}}" est prêt pour les images',
    descriptionOptional: 'Description (Optionnelle)',
    noDescriptionProvided: 'Aucune description fournie',
    deleteDialog: {
      title: 'Confirmer la suppression',
      description:
        'Êtes-vous sûr de vouloir supprimer {{count}} images sélectionnées? Cette action ne peut pas être annulée.',
    },
    deleteProjectDialog: {
      title: 'Supprimer le projet ?',
      description:
        'Supprimer « {{name}} » avec toutes ses images et segmentations ? Cette action est irréversible.',
    },
    deleteImageDialog: {
      title: "Supprimer l'image ?",
      description:
        'Supprimer « {{name}} » et sa segmentation ? Cette action est irréversible.',
      videoTitle: 'Supprimer la vidéo ?',
      videoDescription:
        'Supprimer la vidéo « {{name}} » avec toutes ses images et leurs segmentations ? Cette action est irréversible.',
    },
    selectProjectHeader: 'Sélectionner un Projet',
    noProjects: 'Aucun projet trouvé',
  },
  errors: {
    noProjectOrUser: 'Erreur : Aucun projet ou utilisateur sélectionné',
    unknown: 'Erreur inconnue',
    network:
      'Erreur de connexion réseau. Veuillez vérifier votre connexion Internet.',
    unauthorized: 'Accès refusé. Veuillez vous reconnecter.',
    forbidden: "Vous n'avez pas la permission d'effectuer cette action.",
    notFound: "La ressource demandée n'a pas été trouvée.",
    conflict:
      'Cet email est déjà enregistré. Essayez de vous connecter ou utilisez un autre email.',
    invalidCredentials:
      'Email ou mot de passe invalide. Veuillez vérifier vos identifiants.',
    validation: 'Erreur de validation. Veuillez vérifier votre saisie.',
    general: "Une erreur inattendue s'est produite. Veuillez réessayer.",
    server: 'Erreur du serveur. Veuillez réessayer plus tard.',
    timeout: "Délai d'attente de la demande dépassé. Veuillez réessayer.",
    sessionExpired:
      'Votre session a expiré. Veuillez vous reconnecter pour continuer.',
    tooManyRequests:
      'Trop de demandes. Veuillez patienter un moment et réessayer.',
    serverUnavailable:
      'Service temporairement indisponible. Veuillez réessayer dans quelques minutes.',
    clientError:
      'Erreur de demande. Veuillez vérifier votre saisie et réessayer.',
    emailAlreadyExists:
      'Cet email est déjà enregistré. Essayez de vous connecter ou utilisez un autre email.',
    validationErrors: {
      projectNameRequired: 'Veuillez saisir un nom de projet',
      projectTypeRequired: 'Choisissez un type de projet',
      loginRequired: 'Vous devez être connecté pour créer un projet',
      emailRequired: "L'e-mail est requis",
      passwordRequired: 'Le mot de passe est requis',
      invalidEmail: 'Veuillez saisir une adresse e-mail valide',
      passwordTooShort: 'Le mot de passe doit contenir au moins 6 caractères',
      passwordsDoNotMatch: 'Les mots de passe ne correspondent pas',
      confirmationRequired: 'Veuillez confirmer votre action',
      fieldRequired: 'Ce champ est requis',
    },
    operations: {
      loadProject:
        'Impossible de charger le projet. Vérifiez votre connexion et réessayez.',
      saveProject:
        'Impossible de sauvegarder les modifications du projet. Veuillez réessayer.',
      uploadImage:
        "Impossible de télécharger l'image. Vérifiez le format et la taille du fichier.",
      deleteImage:
        "Impossible de supprimer l'image. Essayez de rafraîchir la page et répéter l'action.",
      processImage:
        "Le traitement de l'image a échoué. Essayez avec une image différente ou contactez le support.",
      segmentation:
        "La segmentation a échoué. Essayez d'utiliser un modèle différent ou ajuster les paramètres.",
      export:
        "Échec de l'exportation des données. Vérifiez que les données sont disponibles.",
      login: 'Échec de la connexion. Vérifiez votre email et mot de passe.',
      logout: 'Échec de la déconnexion. Essayez de fermer votre navigateur.',
      register: "Échec de l'inscription. Cet email pourrait déjà être utilisé.",
      updateProfile:
        'Impossible de mettre à jour le profil. Vérifiez les informations fournies.',
      changePassword:
        'Impossible de changer le mot de passe. Vérifiez votre mot de passe actuel.',
      deleteAccount:
        'Impossible de supprimer le compte. Contactez le support pour assistance.',
      resetPassword:
        "Échec de la réinitialisation du mot de passe. Vérifiez l'adresse email fournie.",
      updateConsent:
        'Impossible de mettre à jour les préférences de consentement. Veuillez réessayer.',
      unshareProject: 'Impossible de supprimer le projet des projets partagés',
      deleteProject:
        "Impossible de supprimer le projet. Assurez-vous d'avoir les permissions nécessaires.",
    },
    deleteAnnotations: 'Échec de la suppression des annotations',
    deleteImages: 'Erreur lors de la suppression des images sélectionnées',
    contexts: {
      dashboard: 'Erreur du tableau de bord',
      project: 'Erreur de projet',
      image: "Erreur d'image",
      segmentation: 'Erreur de segmentation',
      export: "Erreur d'exportation",
      auth: "Erreur d'authentification",
      profile: 'Erreur de profil',
      settings: 'Erreur de paramètres',
    },
  },
  images: {
    uploadImages: 'Télécharger des images ou vidéos',
    dragDrop: 'Glissez et déposez les images ou vidéos ici',
    clickToSelect: 'ou cliquez pour sélectionner des fichiers',
    acceptedFormats:
      'Images : JPEG, PNG, TIFF, BMP (max 20 Mo) — Vidéos : MP4, AVI, MOV, MKV, WebM, ND2, TIFF multipage (max 100 Go)',
    uploadProgress: 'Progression du téléchargement',
    readyToUpload: 'Prêt à télécharger',
    uploadingTo: "Sélectionnez d'abord un projet",
    currentProject: 'projet actuel',
    autoSegment: 'Segmenter automatiquement les images après téléchargement',
    uploadCompleted: 'Téléchargement terminé',
    uploadFailed: 'Téléchargement échoué',
    imagesUploaded: 'Images téléchargées avec succès',
    imagesFailed: 'Échec du téléchargement des images',
    viewAnalyses: 'Voir les analyses',
    noAnalysesYet: "Pas encore d'analyses",
    runAnalysis: "Exécuter l'analyse",
    viewResults: 'Voir les résultats',
    dropImagesHere: 'Déposez les fichiers ici...',
    selectProjectFirst: "Veuillez d'abord sélectionner un projet",
    registerChannels: {
      promptTitle: 'Recaler les canaux ?',
      help: 'Corrige les petits décalages entre canaux au téléversement en alignant chacun sur le premier (translation uniquement).',
      confirm: 'Recaler et téléverser',
      decline: 'Téléverser sans recalage',
      confirmNext: 'Recaler',
      declineNext: 'Ne pas recaler',
    },
    flatField: {
      promptTitle: 'Corriger l’éclairage inégal ?',
      help: 'La lumière TIRF est plus intense au centre du champ que sur les bords : le même microtubule paraît donc plus brillant au centre. Si vous répondez oui, ce sont les images elles-mêmes qui sont corrigées au téléversement : l’éditeur, la segmentation, les kymographes et les intensités exportées utilisent alors les images corrigées. Ce choix ne peut pas être annulé ensuite ; les données originales sont conservées telles qu’elles ont été enregistrées. La correction nécessite une image d’une solution fluorescente prise avec le même objectif, le même laser, le même angle TIRF et le même grossissement, sur la même partie du capteur de la caméra que la vidéo, ou sur une plus grande si les deux fichiers sont des .nd2. La vidéo ne peut pas servir de référence à elle-même : une image TIRF brute est surtout constituée de l’offset de la caméra, elle paraît donc uniforme même quand l’éclairage ne l’est pas.',
      decline: 'Non, téléverser tel quel',
      confirm: 'Oui, corriger les images',
      upload: 'Corriger et téléverser',
      pick: 'Choisir les fichiers de référence',
      pickHint:
        'Un .nd2 ou .tif de solution fluorescente par canal fluorescent, associé par raie laser (p. ex. 488) ou longueur d’onde. Un .tif à un seul canal indique sa raie dans le nom du fichier (InSol 488.tif). L’IRM n’est jamais corrigé.',
      remove: 'Retirer {{name}}',
      needReference:
        'Choisissez un fichier de référence, ou revenez en arrière et téléversez sans la correction.',
      stillImages:
        'Seules les vidéos et les piles (.nd2, .tif multipage) sont corrigées ; les images fixes sont téléversées telles quelles.',
      tooLarge:
        '{{name}} dépasse 1 Go ; une référence de solution ne compte que quelques images.',
      tooMany: 'Au plus {{max}} fichiers de référence.',
      wrongType: '{{name}} : une référence doit être un fichier .nd2 ou .tif.',
      applied:
        '{{file}} : les images de {{channels}} ont été corrigées de l’éclairage inégal.',
      notApplied:
        '{{file}} : les images de {{channel}} n’ont pas été corrigées de l’éclairage inégal et restent telles qu’enregistrées, {{reason}}.',
      nothingToCorrect:
        '{{file}} : rien n’a été corrigé pour l’éclairage inégal, le fichier ne contient aucun canal fluorescent de vidéo.',
      reason: {
        noReference:
          'aucun fichier de référence ne lui correspond (indiquez la raie laser dans le nom du canal ou, pour un fichier à un seul canal, dans celui du fichier, p. ex. 488)',
        ambiguous:
          'plusieurs références lui correspondent : chargez une seule image de solution de sa raie laser',
        unreadable: 'le fichier de référence n’a pas pu être lu',
        sizeMismatch: 'la référence a une autre taille d’image',
        otherSetup:
          'la référence a été prise avec une autre caméra, un autre mode de caméra ou un autre grossissement, ou sur une partie du capteur qui ne couvre pas la vidéo',
        unsupportedData:
          'ses images ne sont pas des valeurs brutes de la caméra',
        noPlanes: 'aucune image ne permet d’estimer l’offset de la caméra',
        weakReference:
          'la référence est trop faible par rapport au fond de la vidéo pour un profil fiable',
        badFit:
          'la référence ne montre pas de profil d’éclairage net (est-ce une image de l’échantillon plutôt que de la solution ?)',
        otherLine: 'la référence est d’une autre raie laser',
        irmChannel: 'son fichier l’enregistre sur le trajet lumineux IRM',
        lineConflict:
          'le nom d’un canal et la raie laser enregistrée dans son fichier se contredisent',
        notSmooth:
          'la référence n’est pas lisse (une bulle, un bord ou une impureté)',
        saturated: 'la référence est saturée (surexposée)',
        offsetMismatch:
          'la référence a été acquise avec un autre réglage de la caméra',
        other: 'la correction n’a pas pu être effectuée',
      },
      timeApart:
        '{{file}} : la référence de {{channel}} a été acquise à {{hours}} h de la vidéo. Si le microscope a été réaligné entre-temps, acquérez-en une nouvelle.',
      otherAngle:
        '{{file}} : la référence de {{channel}} a été prise à un autre angle TIRF (référence {{reference}}, vidéo {{video}}), la lumière peut donc s’y répartir autrement. Pour une correction fiable, enregistrez la solution à l’angle de la vidéo.',
      levelUncertain:
        '{{file}} : {{channel}} a été corrigé, mais la vidéo a peu de fond sombre permettant d’estimer le niveau sans lumière ; les zones faibles peuvent s’écarter de quelques comptes.',
    },
    projectRequired:
      'Vous devez sélectionner un projet avant de pouvoir télécharger des images',
    pending: 'En attente',
    uploading: 'Téléchargement',
    processing: 'Traitement',
    complete: 'Terminé',
    error: 'Erreur',
    imageDeleted: 'Image supprimée avec succès',
    deleteImageFailed: "Échec de la suppression de l'image",
    deleteImageError: "Erreur lors de la suppression de l'image",
    imageAlreadyProcessing: "L'image est déjà en cours de traitement",
    processImageFailed: "Échec du traitement de l'image",
    upload: {
      inProgress:
        'Téléversement en cours. Vous pouvez continuer — suivez la progression en bas à droite.',
      uploading: 'Téléversement de {{success}}/{{total}} fichiers',
      completed: '{{count}} fichiers téléversés avec succès',
      completedWithFailures: '{{success}} téléversés, {{failed}} échoués',
      failed: 'Échec du téléversement',
      cancelled: 'Téléversement annulé',
      cancelButton: 'Annuler le téléversement',
      preparing: 'Préparation du téléversement de {{count}} fichiers...',
      /** Status line under the upload bar. Composed as a KEY in the
       *  upload state machine (which lives outside LanguageProvider and
       *  therefore cannot translate) and rendered here. */
      op: {
        interrupted: 'Téléversement interrompu par le rechargement de la page',
        uploadingFile: 'Téléversement ({{index}}/{{total}})',
        processingFile: 'Traitement ({{index}}/{{total}})',
        completedSummary:
          'Téléversement terminé : {{success}} réussis, {{failed}} échoués',
        preparing: 'Préparation du téléversement de {{count}} fichiers...',
        uploadingVideo: 'Téléversement de la vidéo {{index}}/{{total}}',
        processingOnServer: 'Traitement sur le serveur',
        uploadedWithFailures: '{{uploaded}} téléversés, {{failed}} échoués',
        uploadedOk: '{{count}} fichiers téléversés avec succès',
        uploadingFiles: 'Téléversement de {{count}} fichiers...',
        countUploaded: '{{count}} téléversés',
        countFailed: '{{count}} échoués',
        countCancelled: '{{count}} annulés',
        noFiles: 'aucun fichier traité',
        retryingChunk:
          'Nouvelle tentative du bloc {{index}} (essai {{attempt}})',
        processingChunk: 'Traitement du bloc {{index}} sur {{total}}',
        chunksDone: '{{done}} blocs sur {{total}} terminés',
        uploadingChunk: 'Téléversement du bloc {{index}} sur {{total}}',
        persistingOriginal: "Enregistrement de l'original",
        extractingFramesStart: 'Extraction des images',
        extractingFrames: 'Extraction des images {{current}}/{{total}}',
        extractingFramesPct: 'Extraction des images ({{percent}} %)',
        correctingDrift: 'Correction de la dérive',
        correctingDriftPosition:
          'Correction de la dérive (position {{index}}/{{total}})',
        position: 'Position {{index}}/{{total}}',
        generatingThumbnail: 'Génération de la vignette',
        flatField: 'Correction de l’éclairage inégal',
        persistingPositions: 'Enregistrement des positions',
        videoReady: 'Vidéo prête',
      },
      alreadyInProgress: 'Un téléversement est déjà en cours pour ce projet',
      remaining: '~{{time}} restant',
      project: 'Projet :',
      view: 'Voir',
      filesProgress: '{{success}} sur {{total}} fichiers ({{percent}} %)',
      chunkProgress: 'Partie {{current}}/{{total}}',
    },
  },
  specimens: {
    preview: {
      byModel:
        'Images réelles segmentées par ce modèle, avec les contours qu’il a produits.',
      byType:
        'Images réelles de projets de ce type, avec la segmentation produite par leur modèle.',
      alt: 'Image d’exemple de type {{type}} avec la segmentation produite par {{model}}.',
    },
  },
  settings: {
    manageSettings: 'Gérer vos préférences de compte',
    appearance: 'Apparence',
    api: 'API',
    apiKeys: {
      title: 'Clés API',
      description:
        "Les clés API permettent à des scripts et à d'autres programmes d'utiliser SpheroSeg en votre nom via l'API publique. Une clé ne fonctionne que pour l'API : elle ne permet pas de se connecter à l'application, de modifier votre compte ni de gérer d'autres clés.",
      createTitle: 'Créer une clé',
      nameLabel: 'Nom',
      namePlaceholder: "p. ex. Pipeline d'analyse",
      expiryLabel: 'Expiration',
      expiryNever: 'Jamais',
      expiryDays: 'Dans {{days}} jours',
      create: 'Créer la clé',
      creating: 'Création…',
      createdTitle: 'Votre nouvelle clé API',
      createdWarning:
        'Copiez-la maintenant. Seule une empreinte de la clé est enregistrée, elle ne pourra donc plus être affichée.',
      copy: 'Copier',
      copied: 'Copié dans le presse-papiers',
      copyFailed:
        'Copie impossible. Sélectionnez la clé et copiez-la manuellement.',
      done: "Je l'ai enregistrée",
      listTitle: 'Vos clés',
      empty: "Vous n'avez pas encore de clé API.",
      colName: 'Nom',
      colKey: 'Clé',
      colCreated: 'Créée',
      colLastUsed: 'Dernière utilisation',
      colExpires: 'Expiration',
      neverUsed: 'Jamais',
      noExpiry: 'Jamais',
      expired: 'Expirée',
      revoke: 'Révoquer',
      revokeTitle: 'Révoquer cette clé ?',
      revokeDescription:
        'Tout ce qui utilise la clé « {{name}} » cessera immédiatement de fonctionner. Cette action est irréversible.',
      revoked: 'Clé API révoquée',
      loadFailed: 'Impossible de charger vos clés API',
      createFailed: 'Impossible de créer la clé API',
      revokeFailed: 'Impossible de révoquer la clé API',
      limitReached:
        "Vous avez atteint la limite de {{max}} clés. Révoquez-en une que vous n'utilisez plus.",
      impersonationForbidden:
        "Les clés API ne peuvent pas être créées ni révoquées pendant l'emprunt d'identité d'un utilisateur.",
      usageTitle: 'Utiliser une clé',
      usageDescription:
        "Envoyez la clé dans l'en-tête Authorization de chaque requête :",
    },
    themeSettings: 'Paramètres du thème',
    systemDefault: 'Défaut du système',
    languageSettings: 'Paramètres de langue',
    selectLanguage: 'Sélectionner la langue',
    accountSettings: 'Paramètres du compte',
    notificationSettings: 'Paramètres de notification',
    emailNotifications: 'Notifications par email',
    pushNotifications: 'Notifications push',
    profileSettings: 'Paramètres du profil',
    profileUpdated: 'Profil mis à jour avec succès',
    profileUpdateFailed: 'Échec de la mise à jour du profil',
    saveChanges: 'Enregistrer les modifications',
    savingChanges: 'Enregistrement...',
    notifications: {
      projectUpdates: 'Mises à jour des projets',
      analysisCompleted: 'Analyse terminée',
      newFeatures: 'Nouvelles fonctionnalités',
      marketingEmails: 'Emails marketing',
      billing: 'Notifications de facturation',
    },
    personal: 'Informations personnelles',
    fullName: 'Nom complet',
    organization: 'Organisation',
    department: 'Département',
    publicProfile: 'Profil public',
    bio: 'Biographie',
    makeProfileVisible: 'Rendre mon profil visible aux autres chercheurs',
    dangerZone: 'Zone de danger',
    deleteAccountWarning:
      "Une fois que vous supprimez votre compte, il n'y a pas de retour en arrière. Toutes vos données seront définitivement supprimées.",
    currentPassword: 'Mot de passe actuel',
    newPassword: 'Nouveau mot de passe',
    confirmNewPassword: 'Confirmer le nouveau mot de passe',
    modelSelection: {
      models: {
        hrnet: {
          name: 'HRNet',
          description:
            'Modèle rapide et efficace pour la segmentation en temps réel',
        },
        cbam: {
          name: 'CBAM-ResUNet',
          description:
            "Modèle de segmentation précis avec mécanismes d'attention",
        },
        unet_spherohq: {
          name: 'UNet (SpheroHQ)',
          description:
            "Meilleures performances sur l'ensemble de données SpheroHQ - optimisé pour la segmentation de sphéroïdes avec vitesse et précision équilibrées (~0.25s/image, 10 img/s)",
        },
        spheroid_disintegration: {
          name: 'Désintégration des sphéroïdes',
          description:
            'UNet++ avec encodeur EfficientNet-B5 — segmentation en 3 classes (fond / couronne / noyau dense) de sphéroïdes en désintégration ; prédit le noyau directement, référence de la fraction hors noyau et de l’Indice de Désintégration (~0.7s/image)',
        },
        segformer: {
          name: 'SegFormer',
          description:
            'Modèle basé sur un transformeur (SegFormer-B0) pour les sphéroïdes en fond clair — précision maximale (93% IoU) et très rapide (~13 ms/image)',
        },
        mamba_unet: {
          name: 'Mamba-UNet',
          description:
            'U-Net avec goulot Mamba (state-space) bidirectionnel — meilleure robustesse sur images hors distribution (optique inconnue, échantillons traités, morphologies inhabituelles)',
        },
        sperm: {
          name: 'Morphologie des spermatozoïdes',
          description:
            'Modèle de morphologie spermatique avec extraction de squelette pour mesurer la tête, la pièce intermédiaire et la queue',
        },
        sperm_2part: {
          name: 'Morphologie des spermatozoïdes (tête + queue)',
          description:
            'Modèle de spermatozoïdes en deux parties : mesure la tête et la queue, sans pièce intermédiaire distincte',
        },
        wound: {
          name: 'Cicatrisation des plaies (scratch assay)',
          description:
            'U-Net avec encodeur MiT-B5 (SegFormer) pour la segmentation binaire des plaies en microscopie de scratch-assay (~32 ms sur A5000, 90 % IoU sur le jeu de test externe)',
        },
        microtubule: {
          name: 'Microtubules (ResEnc-M + instanceur par courbure)',
          description:
            "Segmentation d'instances pour les time-lapses de microtubules IRM. Un réseau nnU-Net ResEnc-M prédit l'avant-plan des filaments, puis un instanceur borné en courbure le sépare en centerlines individuelles, résolvant chaque croisement sous une borne dure de 0,25 rad/px. Entraîné uniquement sur des images synthétiques, sans annotation humaine. ~0,6–2,5 s/image ; seul modèle de la plateforme à sortie polyligne native.",
        },
        microcapsule: {
          name: 'Microcapsule',
          description:
            "Segmentation d'instances pour les microcapsules (objets ronds) en microscopie à champ clair. Un U-Net compact distillé de Meta SAM 3 renvoie un contour propre en pleine résolution par capsule et sépare les capsules jointives par un watershed ; les capsules coupées par le bord de l'image sont exclues des métriques (aire, périmètre, compacité).",
        },
        neurite_soma: {
          name: 'Neurite / Soma (nnU-Net ResEnc-M)',
          description:
            'Segmentation sémantique à deux classes de neurones en microscopie de fluorescence — neurite (prolongements) et soma (corps cellulaire) — à partir du seul canal tubuline. nnU-Net v2 ResEnc-M, ensemble de 3 folds avec TTA par miroir et terme topologique clDice sur la classe neurite. Dice sur données réservées 0,832 neurite / 0,915 soma.',
        },
        neurite_soma_merged: {
          name: 'Neurite / soma – nnU-Net (canaux fusionnés)',
          description:
            'Segmentation sémantique à deux classes des neurones — neurite et soma — pour les images de fluorescence où la cellule apparaît lorsque plusieurs canaux sont pris ensemble. Vous cochez les canaux avant de segmenter ; chacun est normalisé par son propre bruit et ils sont fusionnés en une image en niveaux de gris, segmentée par un ensemble de 4 folds de nnU-Net v2 ResEnc-M. Dice sur images réservées 0,843 neurite / 0,879 soma. Sur un marquage faible, il ne trouve qu’une partie des neurites et souvent aucun soma : vérifiez donc ces images dans l’éditeur.',
        },
        neurite_soma_classical: {
          name: 'Neurite / Soma – classique (canaux fusionnés)',
          description:
            'Segmentation classique, sans entraînement, des neurites et des somas pour les images de fluorescence où la cellule n’apparaît que lorsque plusieurs canaux sont pris ensemble. Vous cochez les canaux avant de segmenter ; chacun est normalisé par son propre bruit et ils sont fusionnés en une seule image en niveaux de gris. Les neurites proviennent d’un filtre de crêtes de Meijering, les somas d’un test de largeur et de forme. S’exécute sur le CPU en une seconde environ par image de 1024 × 1024. Les somas faibles et diffus ne sont trouvés qu’une partie du temps : vérifiez-les dans l’éditeur.',
        },
        medusa: {
          name: 'MEDUSA (filopodia)',
          description: 'Segmentation et suivi des filopodes (accès restreint)',
        },
      },
    },
    detectHoles: 'Détecter les Trous',
    detectHolesDescription:
      'Activer la détection des structures internes et des trous dans les cellules',
    modelSelected: 'Modèle sélectionné avec succès',
    modelSettingsSaved: 'Paramètres du modèle enregistrés avec succès',
    modelSize: {
      small: 'Petit',
      medium: 'Moyen',
      large: 'Grand',
    },
    modelDescription: {
      hrnet:
        'Modèle équilibré avec bonne vitesse et qualité (E2E ~309ms, 4.9 img/s)',
      cbam_resunet:
        "Segmentation la plus précise avec mécanismes d'attention (E2E ~482ms, 2.7 img/s)",
      unet_spherohq:
        'Le modèle le plus rapide après optimisations! Excellent pour le traitement en temps réel (E2E ~286ms, 5.5 img/s)',
      spheroid_disintegration:
        'Modèle UNet++ / EfficientNet-B5 à 3 classes (fond / couronne / noyau) pour sphéroïdes en désintégration ; prédit le noyau dense directement, référence de la fraction hors noyau et de l’Indice de Désintégration (30,7M paramètres)',
      segformer:
        'Modèle SegFormer-B0 basé sur un transformeur, entraîné sur le jeu de données SpheroMix. Meilleure précision de segmentation des sphéroïdes de la plateforme (93% IoU), tout en étant le modèle le plus petit et le plus rapide (~13 ms/image).',
      mamba_unet:
        'U-Net avec goulot Mamba (state-space) bidirectionnel (90,75M paramètres). Meilleure généralisation hors distribution de la plateforme (HTS-Seg IoU 0,587) : pour laboratoires externes, optique inconnue, échantillons traités et morphologies de sphéroïdes inhabituelles.',
      sperm:
        'Modèle de morphologie spermatique avec extraction de squelette pour la mesure de la tête, de la pièce intermédiaire et de la queue',
      sperm_2part:
        'Modèle de spermatozoïdes en deux parties (tête + queue, sans pièce intermédiaire). Même architecture que Morphologie des spermatozoïdes, affiné sur des spermatozoïdes annotés uniquement en tête et queue.',
      wound:
        'Modèle U-Net + MiT-B5 (encodeur SegFormer) pour la segmentation des plaies en microscopie de scratch-assay. Une seule région de plaie binaire par image ; idéal pour les time-lapses de cicatrisation.',
      microtubule:
        "Segmentation d'instances de microtubules pour la microscopie IRM. Réseau nnU-Net ResEnc-M, instanceur borné en courbure, sortie polyligne native avec tracking géométrique inter-trames.",
      microcapsule:
        "U-Net compact (distillé de Meta SAM 3) pour la segmentation d'instances de microcapsules — aire, périmètre et compacité par capsule, les capsules coupées par le bord étant exclues des métriques.",
      neurite_soma:
        'nnU-Net v2 ResEnc-M (2D, ensemble de 3 folds) pour la segmentation des neurites et des somas en microscopie de fluorescence. Lit le canal tubuline ; Dice sur données réservées 0,832 neurite / 0,915 soma. Entraîné sur des données confocales Leica à ~0,180 µm/px : vérifier les comptages de somas à une autre taille de pixel.',
      neurite_soma_merged:
        'nnU-Net v2 ResEnc-M (2D, ensemble de 4 folds) pour segmenter neurites et somas sur des images de fluorescence fusionnées à partir de plusieurs canaux : vous cochez les canaux, chacun est normalisé par son propre bruit de fond et ils sont fusionnés en une image en niveaux de gris. Dice sur images réservées 0,843 neurite / 0,879 soma, sur 15 images corrigées à la main provenant de quatre puits à environ 0,18 µm/px. Sur un marquage faible, il ne trouve qu’une partie des neurites et souvent aucun soma : vérifiez donc ces images dans l’éditeur.',
      neurite_soma_classical:
        'Segmentation classique des neurites et des somas, sans réseau de neurones et sans poids (filtre de crêtes de Meijering et règles de forme ; CPU uniquement, environ 1,3 s par image de 1024 × 1024). Pour les images de fluorescence où une cellule n’est visible que lorsque plusieurs canaux sont pris ensemble : vous cochez les canaux, chacun est normalisé par son propre bruit de fond et ils sont fusionnés en une seule image en niveaux de gris. Les somas faibles et diffus ne sont trouvés qu’une partie du temps : vérifiez-les dans l’éditeur.',
      medusa: 'Segmentation et suivi des filopodes (accès restreint)',
    },
    dataUsageTitle: 'Utilisation des données et confidentialité',
    dataUsageDescription:
      "Contrôlez comment vos données sont utilisées pour l'apprentissage automatique et la recherche",
    allowMLTraining: {
      label: "Permettre l'entraînement des modèles ML",
      description:
        "Permettre l'utilisation de vos données pour entraîner et améliorer nos modèles de segmentation",
    },
    consent: {
      privacyNotice:
        'Votre confidentialité est importante pour nous. Ces paramètres contrôlent comment vos images téléchargées et données de segmentation peuvent être utilisées pour améliorer nos modèles ML. Vous pouvez modifier ces préférences à tout moment.',
      dataUsageNote:
        "Les données des utilisateurs qui choisissent de ne pas participer ne seront incluses dans aucun pipeline d'entraînement.",
      algorithmImprovement: {
        label: 'Amélioration des Algorithmes',
        description:
          'Utiliser les données pour améliorer la précision et la vitesse de segmentation',
      },
      featureDevelopment: {
        label: 'Développement de Fonctionnalités',
        description:
          'Aider à développer de nouvelles fonctionnalités et capacités',
      },
      lastUpdated: 'Dernière mise à jour',
      savePreferences: 'Sauvegarder les Préférences de Consentement',
      savingPreferences: 'Sauvegarde...',
    },
    cancel: 'Annuler',
    deleting: 'Suppression...',
    deleteAccount: 'Supprimer le Compte',
    accountDeleted: 'Compte supprimé avec succès',
    deleteAccountError: 'Échec de la suppression du compte',
    deleteAccountDialog: {
      title: 'Supprimer le compte',
      description:
        'Cette action ne peut pas être annulée. Cela supprimera définitivement votre compte et retirera toutes vos données de nos serveurs.',
      whatWillBeDeleted: 'Ce qui sera supprimé :',
      deleteItems: {
        account: 'Votre compte utilisateur et profil',
        projects: 'Tous vos projets et images',
        segmentation: 'Toutes les données de segmentation et résultats',
        settings: 'Paramètres de compte et préférences',
      },
      confirmationLabel: 'Veuillez taper {email} pour confirmer :',
      confirmationPlaceholder: '{email}',
      passwordLabel: 'Saisissez votre mot de passe :',
      wrongCredentials: 'L’e-mail ou le mot de passe est incorrect',
    },
    fillAllFields: 'Veuillez remplir tous les champs requis',
    passwordsDoNotMatch: 'Les mots de passe ne correspondent pas',
    passwordTooShort: 'Le mot de passe doit contenir au moins 6 caractères',
    passwordChanged: 'Mot de passe changé avec succès',
    passwordsMatch: 'Les mots de passe correspondent',
    changingPassword: 'Changement du mot de passe...',
    changePassword: 'Changer le Mot de Passe',
    languageUpdated: 'Langue mise à jour avec succès',
    themeUpdated: 'Thème mis à jour avec succès',
    appearanceDescription: "Personnalisez l'apparence de l'application",
    language: 'Langue',
    languageDescription: 'Sélectionnez votre langue préférée',
    theme: 'Thème',
    themeDescription: 'Choisissez le thème clair, sombre ou système',
    light: 'Clair',
    dark: 'Sombre',
    system: 'Système',
    pageTitle: 'Settings',
    profile: 'Profile',
    account: 'Account',
  },
  auth: {
    signIn: 'Se connecter',
    signUp: "S'inscrire",
    redirectingToDashboard: 'Redirection vers le tableau de bord...',
    signOut: 'Se déconnecter',
    forgotPassword: 'Mot de passe oublié ?',
    resetPassword: 'Réinitialiser le mot de passe',
    dontHaveAccount: "Vous n'avez pas de compte ?",
    alreadyHaveAccount: 'Vous avez déjà un compte ?',
    signInWith: 'Se connecter avec',
    signUpWith: "S'inscrire avec",
    orContinueWith: 'ou continuer avec',
    rememberMe: 'Se souvenir de moi',
    emailRequired: "L'email est requis",
    passwordRequired: 'Le mot de passe est requis',
    invalidEmail: 'Adresse email invalide',
    passwordTooShort: 'Le mot de passe doit contenir au moins 6 caractères',
    passwordsDontMatch: 'Les mots de passe ne correspondent pas',
    successfulSignIn: 'Connexion réussie',
    successfulSignUp: 'Inscription réussie',
    verifyEmail: 'Veuillez vérifier votre email pour confirmer votre compte',
    successfulSignOut: 'Déconnexion réussie',
    signOutFailed: 'La déconnexion a échoué. Veuillez réessayer.',
    checkingAuthentication: "Vérification de l'authentification...",
    loadingAccount: 'Chargement de votre compte...',
    processingRequest: 'Traitement de votre demande...',
    signInToAccount: 'Connectez-vous à votre compte',
    accessPlatform:
      'Accédez à la plateforme de segmentation d’images de microscopie',
    emailAddress: 'Adresse e-mail',
    emailPlaceholder: 'vous@exemple.com',
    password: 'Mot de passe',
    passwordPlaceholder: '••••••••',
    signingIn: 'Connexion en cours...',
    fillAllFields: 'Veuillez remplir tous les champs',
    signInSuccess: 'Connexion réussie',
    signInFailed: 'Échec de la connexion',
    registrationSuccess: 'Inscription réussie',
    registrationFailed: "Échec de l'inscription",
    logoutFailed: 'Échec de la déconnexion',
    profileUpdateFailed: 'Échec de la mise à jour du profil',
    welcomeMessage:
      'Bienvenue sur la plateforme de segmentation d’images de microscopie',
    confirmationRequired:
      'Le texte de confirmation est requis et doit correspondre à votre adresse e-mail',
    agreeToTerms: 'En vous connectant, vous acceptez nos',
    termsOfService: 'Conditions de service',
    and: 'et',
    privacyPolicy: 'Politique de confidentialité',
    createAccount: 'Créez votre compte',
    signUpPlatform:
      'Inscrivez-vous pour utiliser la plateforme de segmentation d’images de microscopie',
    confirmPassword: 'Confirmer le mot de passe',
    passwordsMatch: 'Les mots de passe correspondent',
    passwordsDoNotMatch: 'Les mots de passe ne correspondent pas',
    agreeToTermsCheckbox: "J'accepte les",
    mustAgreeToTerms: 'Vous devez accepter les conditions générales',
    creatingAccount: 'Création du compte...',
    alreadyLoggedIn: 'Vous êtes déjà connecté',
    alreadySignedUp: 'Vous êtes déjà inscrit et connecté.',
    goToDashboard: 'Aller au tableau de bord',
    signUpFailed: "Échec de l'inscription",
    enterEmailForReset: 'Entrez votre email pour réinitialiser le mot de passe',
    sending: 'Envoi...',
    sendNewPassword: 'Envoyer nouveau mot de passe',
    emailSent: 'Email envoyé',
    checkEmailForNewPassword:
      'Si un compte existe pour cette adresse, un lien de réinitialisation est en route vers votre boîte de réception. Il peut mettre quelques minutes à arriver.',
    resetPasswordEmailSent:
      'Si un compte existe pour cette adresse, un lien de réinitialisation du mot de passe a été envoyé',
    resetPasswordError: 'Erreur lors de la réinitialisation du mot de passe',
    backToSignIn: 'Retour à la connexion',
    didntReceiveEmail: "Vous n'avez pas reçu l'email ?",
    rememberPassword: 'Vous vous souvenez de votre mot de passe ?',
    redirectingToSignIn: 'Redirecting to sign-in...',
    tryAgain: 'Réessayer',
    tokenMissing: "Jeton d'authentification manquant",
    tokenExpired: "Jeton d'authentification expiré",
    pleaseSignInAgain: 'Veuillez vous reconnecter',
    enterNewPassword: 'Entrez votre nouveau mot de passe',
    newPassword: 'Nouveau mot de passe',
    confirmPasswordPlaceholder: 'Confirmez votre mot de passe',
    passwordRequirements: 'Le mot de passe doit contenir au moins 8 caractères',
    resettingPassword: 'Réinitialisation du mot de passe...',
    passwordResetSuccess: 'Mot de passe réinitialisé avec succès',
    passwordResetSuccessMessage:
      'Votre mot de passe a été réinitialisé avec succès. Vous pouvez maintenant vous connecter avec votre nouveau mot de passe.',
    invalidResetToken: 'Lien de réinitialisation invalide',
    invalidResetTokenMessage:
      'Ce lien de réinitialisation de mot de passe est invalide ou a expiré. Veuillez demander une nouvelle réinitialisation.',
    requestNewReset: 'Demander une nouvelle réinitialisation',
  },
  profile: {
    title: 'Profil',
    about: 'À propos',
    activity: 'Activité',
    projects: 'Projets',
    papers: 'Articles',
    analyses: 'Analyses',
    recentProjects: 'Projets récents',
    recentAnalyses: 'Analyses récentes',
    accountDetails: 'Détails du compte',
    accountType: 'Type de compte',
    joinDate: "Date d'inscription",
    lastActive: 'Dernière activité',
    projectsCreated: 'Projets créés',
    imagesUploaded: 'Images téléchargées',
    segmentationsCompleted: 'Segmentations terminées',
    editProfile: 'Modifier le profil',
    joined: 'Rejoint',
    copyApiKey: 'Copier la clé API',
    collaborators: 'Collaborateurs',
    noCollaborators: 'Aucun collaborateur',
    connectedAccounts: 'Comptes connectés',
    connect: 'Connecter',
    recentActivity: 'Activité récente',
    noRecentActivity: 'Aucune activité récente',
    statistics: 'Statistiques',
    totalImagesProcessed: "Total d'images traitées",
    recentPublications: 'Publications récentes',
    viewAll: 'Voir tout',
    noPublications: 'Aucune publication pour le moment',
    today: "aujourd'hui",
    yesterday: 'hier',
    daysAgo: 'jours passés',
    completionRate: 'taux de completion',
    createdProject: 'A créé le projet',
    completedSegmentation: 'A terminé la segmentation pour',
    uploadedImage: "A téléchargé l'image",
    avatar: {
      uploadButton: 'Télécharger Avatar',
      selectFile: "Sélectionner l'image d'avatar",
      cropTitle: 'Recadrer votre Avatar',
      cropDescription: 'Recadrez votre avatar pour un ajustement parfait',
      zoomLevel: 'Niveau de Zoom',
      cropInstructions:
        'Glissez pour repositionner, utilisez le curseur pour zoomer',
      applyChanges: 'Appliquer les Modifications',
      processing: 'Traitement en cours...',
      invalidFileType:
        "Type de fichier invalide. Veuillez sélectionner un fichier d'image.",
      fileTooLarge: 'Fichier trop volumineux. La taille maximale est de 5MB.',
      cropError: "Erreur lors du traitement de l'image. Veuillez réessayer.",
      uploadSuccess: 'Avatar téléchargé avec succès',
      uploadError: "Échec du téléchargement de l'avatar. Veuillez réessayer.",
    },
  },
  segmentation: {
    // Neurite-only editor controls.
    neurite: {
      setAsSoma: 'Définir comme soma',
      setAsNeurite: 'Définir comme neurite',
      assignDone:
        "{{assigned}} neurites attribuées, {{unassigned}} n'ont pas pu l'être",
      assignFailed: "Impossible d'attribuer les neurites",
      somaLabel: 'Soma {{n}}',
      assign: 'Attribuer les neurites aux cellules',
      assignHint:
        "S'exécute sur les polygones dans leur état actuel, les corrections sont donc prises en compte.",
      color: {
        label: 'Couleur :',
        byClass: 'Classe',
        byCell: 'Cellule',
      },
      unassignedCount:
        "{{count}} neurite n'a pas pu être attribuée à une cellule",
      unassignedCount_other:
        "{{count}} neurites n'ont pas pu être attribuées à une cellule",
    },

    selection: {
      selectAll: 'Tout sélectionner',
      deselectAll: 'Tout désélectionner',
      selected: '{{count}} sélectionné(s)',
    },
    resizeSidebar: 'Redimensionner le panneau',
    // Shown when the server refuses a save as built on a stale read
    // (409 SEGMENTATION_STALE); see StaleSaveDialog.
    staleSave: {
      title: 'Cette image a changé sur le serveur',
      body: 'Elle a été mise à jour après son ouverture — par exemple, un suivi s’est terminé ou quelqu’un d’autre l’a enregistrée. Vos modifications non enregistrées portent sur la version précédente et ne peuvent pas être enregistrées par-dessus la nouvelle. Rechargez l’image pour reprendre à partir de son état actuel ; vos modifications non enregistrées sur cette image seront perdues.',
      reload: 'Recharger l’image',
      keepEditing: 'Continuer à modifier',
      leftBehind:
        'Une modification d’une image que vous aviez déjà quittée a été refusée : elle a changé sur le serveur entre-temps, la modification n’a donc pas été enregistrée.',
      reloadedSince:
        'Une modification a été refusée car cette image avait changé sur le serveur. Elle a été rechargée depuis ; veuillez refaire la modification.',
    },
    propagateToImages: {
      title:
        'Propager vers d’autres fichiers du projet : {{count}} microtubule(s)',
      description:
        'Les fichiers choisis reçoivent une copie aux mêmes coordonnées, en plus de ce qu’ils contiennent déjà ; une copie antérieure du même microtubule est remplacée, l’original jamais. À n’utiliser que pour des images du même champ alignées spatialement (recalées) ; l’application ne les aligne pas. Une vidéo reçoit la copie sur chaque trame. Cette action est irréversible.',
      empty: 'Ce projet ne contient pas d’autres fichiers.',
      chosen: '{{count}} sur {{total}} choisis',
      selectAll: 'Tout sélectionner',
      selectNone: 'Tout désélectionner',
      otherSize: 'dimensions différentes',
      busy: 'segmentation en cours',
      segmented: 'déjà segmenté',
      frames: '{{count}} trames',
      confirm: 'Propager vers {{count}} fichier(s)',
      failed: 'Échec de la propagation vers les autres fichiers',
      partial:
        '{{done}} fichiers sur {{total}} contiennent maintenant les microtubules. Pas, ou pas entièrement : {{names}}',
      origin: 'Inchangé, car les microtubules en proviennent : {{names}}',
      noChange: 'Rien à modifier : les fichiers choisis ont déjà ces formes',
      success: 'Propagé vers {{count}} fichier(s)',
    },
    trackOps: {
      propagateSelectedSuccess:
        'Microtubules propagés vers les images suivantes : {{count}}',
      propagateSelectedPartial: '{{done}} sur {{total}} microtubules propagés',
      deleteSelectedPartial: '{{done}} microtubules sur {{total}} supprimés',
      propagateSuccess: 'Microtubule propagé vers {{count}} images suivantes',
      propagateFailed: 'Échec de la propagation du microtubule',
      propagateSelectedFailed:
        'Échec de la propagation des microtubules sélectionnés',
      propagateNoChange:
        'Rien à modifier : les images suivantes ont déjà cette forme',
      propagateSelectedNoChange:
        'Rien à modifier : les images suivantes ont déjà ces formes',
      deleteTrackSuccess: 'Trace supprimée de {{count}} images',
      deleteTrackFailed: 'Échec de la suppression de la trace',
      deleteManyFrameSuccess:
        '{{count}} microtubules supprimés de cette image ; le reste de leurs traces est conservé',
      deleteManyTrackSuccess:
        '{{count}} microtubules supprimés de toutes les images de la vidéo',
      deleteFrameSuccess:
        'Microtubule supprimé de cette image ; le reste de sa trace est conservé',
      deleteFrameFailed:
        'Échec de la suppression du microtubule sur cette image',
      deleteScopeUnavailable:
        'La vidéo est encore en cours de chargement — réessayez dans un instant',
    },
    channelPicker: {
      title: 'Sélectionner le canal à segmenter',
      description:
        'Ce projet contient des images vidéo avec plusieurs canaux. Choisissez le canal à segmenter.',
      confirm: 'Segmenter',
      titleMerge: 'Sélectionner les canaux à fusionner et segmenter',
      descriptionMerge:
        'Cochez un ou plusieurs canaux. Ils sont fusionnés en une seule image en niveaux de gris, et le modèle segmente cette image. À l’export, l’intensité reste mesurée sur chaque canal séparément.',
    },
    mode: {
      view: 'Voir et naviguer',
      edit: 'Modifier',
      editVertices: 'Modifier les sommets',
      moveShape: 'Déplacer la forme',
      addPoints: 'Ajouter des points',
      create: 'Créer',
      createPolygon: 'Créer un polygone',
      createPolyline: 'Créer une polyligne',
      slice: 'Découper',
      delete: 'Supprimer',
      deletePolygon: 'Supprimer le polygone',
      erasePolyline: 'Gomme',
      assignNeurite: 'Attribuer au soma',
      unknown: 'Inconnu',
    },
    modeDescription: {
      view: 'Naviguer et sélectionner les polygones',
      edit: 'Déplacer et modifier les sommets',
      addPoints: 'Ajouter des points entre les sommets',
      create: 'Créer de nouveaux polygones',
      createPolyline:
        'Cliquer pour placer des points, double-cliquer pour terminer la polyligne',
      slice: 'Diviser les polygones avec une ligne',
      delete: 'Supprimer les polygones',
    },
    toolbar: {
      mode: 'Mode',
      keyboard: 'Touche: {{key}}',
      requiresSelection: "Nécessite la sélection d'un polygone",
      requiresPolygonSelection: "Nécessite la sélection d'un polygone",
      resegment: "Resegmenter l'image",
      resegmentTooltipModel: 'Modèle: {{model}} · {{threshold}}',
      resegmentSuccess: 'Image resegmentée',
      resegmentFailed: 'Échec de la resegmentation',
      resegmentConfirmTitle: 'Remplacer les polygones existants ?',
      resegmentConfirmDescription:
        "L'exécution du modèle écrasera la segmentation actuelle. Les modifications manuelles des polygones sur cette image seront perdues.",
      select: 'Sélectionner',
      undoTooltip: 'Annuler (Ctrl+Z)',
      eraserRadius: 'Rayon de la gomme',
      eraserRadiusHint:
        'Rayon de la gomme en pixels de l’image. [ et ] le modifient aussi.',
      undo: 'Annuler',
      redoTooltip: 'Refaire (Ctrl+Y)',
      redo: 'Refaire',
      zoomInTooltip: 'Zoomer (+)',
      zoomIn: 'Zoomer',
      zoomOutTooltip: 'Dézoomer (-)',
      zoomOut: 'Dézoomer',
      resetViewTooltip: 'Réinitialiser la vue (R)',
      resetView: 'Réinitialiser',
      leaveConfirmTitle: 'Enregistrer les modifications avant de quitter ?',
      leaveConfirmDescription:
        'Cette image comporte des modifications non enregistrées. Si vous quittez sans enregistrer, elles seront perdues.',
      saveAndLeave: 'Enregistrer et quitter',
      leaveWithoutSaving: 'Quitter sans enregistrer',
      saveBeforeLeaveFailed:
        "L'enregistrement a échoué. Vos modifications sont toujours là — réessayez ou quittez sans enregistrer.",
      unsavedChanges: 'Modifications non sauvegardées',
      saving: 'Sauvegarde...',
      save: 'Sauvegarder',
      keyboardShortcuts:
        'V: Voir • E: Modifier • M: Déplacer • A: Ajouter • N: Nouveau • S: Découper • D: Supprimer',
      nothingToSave: 'Toutes les modifications sauvegardées',
      sharedAcrossFrames:
        'Enregistré et partagé avec les autres images ({{count}})',
      sharedElsewhereReload:
        "Un enregistrement sur une autre image a aussi modifié celle-ci. Vos modifications non enregistrées ont été conservées — rechargez l'image pour voir la mise à jour.",
    },
    status: {
      polygons: 'polygones',
      vertices: 'sommets',
      visible: 'visibles',
      hidden: 'cachés',
      selected: 'sélectionné',
      saved: 'Sauvegardé',
      unsaved: 'Non sauvegardé',
      noPolygons: 'Aucun polygone',
      startCreating: 'Commencez par créer un polygone',
      polygonList: 'Liste des Polygones',
      external: 'External',
      internal: 'Internal',
      polyline: 'Polyligne',
    },
    // Object classes of the neurite/soma model. Deliberately NOT under
    // `sperm.part` — different model, different vocabulary.
    partClass: {
      neurite: 'Neurite',
      soma: 'Soma',
    },
    shortcuts: {
      buttonText: 'Raccourcis',
      title: 'Raccourcis Clavier',
      dialogTitle: 'Raccourcis Clavier',
      footerNote:
        "Ces raccourcis fonctionnent dans l'éditeur de segmentation pour un travail plus rapide et pratique.",

      // Categories
      categories: {
        modes: "Modes d'Édition",
        actions: 'Actions',
        view: 'Contrôles de Vue',
        navigation: 'Navigation',
      },

      // Mode shortcuts
      viewMode: 'Mode visualisation',
      editVertices: 'Mode édition des sommets',
      addPoints: 'Mode ajout de points',
      moveShape: 'Mode déplacement de forme',
      createPolygon: 'Créer un nouveau polygone',
      sliceMode: 'Mode découpe',
      deleteMode: 'Mode suppression',
      eraserMode: 'Gomme (microtubules)',
      eraserRadius: 'Rayon de la gomme : plus petit / plus grand',

      // Action shortcuts
      save: 'Sauvegarder',
      undo: 'Annuler',
      redo: 'Rétablir',
      deleteSelected: 'Supprimer le polygone sélectionné',
      finishShape: 'Terminer la forme en cours',

      // View shortcuts
      zoom: 'Zoomer/Dézoomer',
      resetView: 'Réinitialiser la vue',
      fitToScreen: "Ajuster à l'écran",

      // Navigation shortcuts
      cycleModes: 'Alterner entre les modes',
      cycleModesReverse: 'Alterner les modes (inverse)',
      cancel: "Annuler l'opération actuelle",
      showHelp: 'Afficher cette aide',

      // Conditions
      requiresSelection: "Nécessite la sélection d'un polygone",

      // Legacy keys (kept for backward compatibility)
      v: 'Mode visualisation',
      e: 'Mode édition des sommets',
      a: 'Mode ajout de points',
      n: 'Créer un nouveau polygone',
      s: 'Mode découpe',
      d: 'Mode suppression',
      shift: 'Maintenir pour ajout automatique de points',
      ctrlZ: 'Annuler',
      ctrlY: 'Rétablir',
      delete: 'Supprimer le polygone sélectionné',
      esc: "Annuler l'opération en cours",
      plus: 'Zoomer',
      minus: 'Dézoomer',
      r: 'Réinitialiser la vue',
    },
    tips: {
      header: 'Conseils :',
      edit: {
        createPoint: 'Cliquez pour créer un nouveau point',
        holdShift:
          'Maintenez Shift pour créer automatiquement une séquence de points',
        closePolygon: 'Fermez le polygone en cliquant sur le premier point',
      },
      slice: {
        startSlice: 'Cliquez pour commencer la découpe',
        endSlice: 'Cliquez à nouveau pour terminer la découpe',
        cancelSlice: 'Esc annule la découpe',
      },
      addPoints: {
        hoverLine: 'Placez le curseur sur la ligne du polygone',
        clickAdd: 'Cliquez pour ajouter un point au polygone sélectionné',
        escCancel: 'Esc termine le mode ajout',
      },
    },
    helpTips: {
      editMode: [
        'Cliquez pour créer un nouveau point',
        'Maintenez Shift pour créer automatiquement une séquence de points',
        'Fermez le polygone en cliquant sur le premier point',
      ],
      slicingMode: [
        'Cliquez pour commencer la découpe',
        'Cliquez à nouveau pour terminer la découpe',
        'Esc annule la découpe',
      ],
      pointAddingMode: [
        'Placez le curseur sur la ligne du polygone',
        'Cliquez pour ajouter un point au polygone sélectionné',
        'Esc quitte le mode ajout',
      ],
    },
    loading: 'Chargement de la segmentation...',
    noPolygons: 'Aucun polygone trouvé',
    polygonNotFound: 'Polygone introuvable',
    invalidSlice: 'Opération de découpe invalide',
    sliceSuccess: 'Polygone découpé avec succès',
    sliceFailed: 'Échec de la découpe du polygone',
    instructions: {
      slice: {
        selectPolygon:
          '1. Cliquez sur un polygone pour le sélectionner pour la découpe',
        placeFirstPoint: '2. Cliquez pour placer le premier point de découpe',
        placeSecondPoint:
          '3. Cliquez pour placer le deuxième point de découpe et effectuer la découpe',
        cancel: 'Appuyez sur ESC pour annuler',
      },
      create: {
        startPolygon: '1. Cliquez pour commencer à créer un polygone',
        continuePoints:
          '2. Continuez à cliquer pour ajouter plus de points (au moins 3 nécessaires)',
        finishPolygon:
          '3. Continuez à ajouter des points ou cliquez près du premier point pour fermer le polygone',
        holdShift: 'Maintenez SHIFT pour ajouter automatiquement des points',
        cancel: 'Appuyez sur ESC pour annuler',
      },
      createPolyline: {
        start: 'Cliquez pour placer le premier point du microtubule',
        finish: 'Appuyez sur Entrée ou double-cliquez pour terminer',
        holdShift: 'Maintenez MAJ pour ajouter des points automatiquement',
        cancel: 'Appuyez sur ÉCHAP pour annuler',
      },
      addPoints: {
        clickVertex:
          "Cliquez sur n'importe quel sommet pour commencer à ajouter des points",
        clickVertexMt:
          'Cliquez sur une extrémité du microtubule pour l’étendre',
        addPointsMt:
          'Cliquez pour ajouter des points, puis appuyez sur Entrée ou double-cliquez pour terminer',
        addPoints:
          'Cliquez pour ajouter des points, puis cliquez sur un autre sommet pour terminer. Cliquez directement sur un autre sommet sans ajouter de points pour supprimer tous les points entre eux.',
        holdShift: 'Maintenez SHIFT pour ajouter automatiquement des points',
        cancel: 'Appuyez sur ESC pour annuler',
        joinHint:
          'Cliquez sur l’extrémité d’une autre polyligne pour les joindre — les étiquettes doivent correspondre, sauf si l’une n’est pas étiquetée',
      },
      editVertices: {
        selectPolygon:
          "Cliquez sur un polygone pour le sélectionner pour l'édition",
        dragVertices: 'Cliquez et faites glisser les sommets pour les déplacer',
        addPoints:
          'Maintenez SHIFT et cliquez sur un sommet pour ajouter des points',
        deleteVertex: 'Double-cliquez sur un sommet pour le supprimer',
      },
      moveShape: {
        dragShape: 'Cliquez et faites glisser une forme pour la déplacer',
        rigid:
          'La forme entière se déplace — les sommets gardent leurs positions relatives',
      },
      erasePolyline: {
        dragToErase:
          'Faites glisser sur les microtubules : la partie sous la gomme est supprimée ; effacer le milieu en coupe un en deux',
        radius: 'Rayon : le curseur de la barre du haut, ou [ et ]',
        escCancels: 'Échap annule le tracé',
      },
      deletePolygon: {
        scribbleToDelete:
          'Cliquez ou tracez sur les formes : tout ce que le trait touche est supprimé au relâchement du bouton',
        escCancelsScribble: 'Esc annule le trait',
      },
      view: {
        selectPolygon: 'Cliquez sur un polygone pour le sélectionner',
        navigation: 'Faites glisser pour déplacer • Défilez pour zoomer',
      },
      assignNeurite: {
        pickNeurite: 'Cliquez sur une neurite pour la sélectionner',
        clickSomas: 'Puis cliquez sur chaque soma auquel elle appartient',
        clickAgainRemoves: 'Recliquez sur un soma attribué pour le retirer',
      },
      modes: {
        assignNeurite: 'Attribuer les neurites',
        slice: 'Mode découpe',
        create: 'Mode création de polygone',
        createPolyline: 'Mode création de microtubule',
        addPoints: 'Mode ajout de points',
        editVertices: 'Mode édition des sommets',
        moveShape: 'Mode déplacement',
        deletePolygon: 'Mode suppression de polygone',
        erasePolyline: 'Mode gomme',
        view: 'Mode visualisation',
      },
      shiftIndicator: '⚡ SHIFT : Ajout automatique de points',
    },
  },
  status: {
    segmented: 'Segmenté',
    processing: 'Traitement en cours',
    queued: 'En file',
    failed: 'Échoué',
    no_segmentation: 'Pas de segmentation',
    disconnected: 'Déconnecté du serveur',
    error: 'Erreur du service ML',
    ready: 'Prêt pour la segmentation',
    online: 'En ligne',
    offline: 'Hors ligne',
    noPolygons: 'Aucun polygone',
  },
  queue: {
    title: 'File de Segmentation',
    connected: 'Connecté',
    disconnected: 'Déconnecté',
    waiting: 'en attente',
    processing: 'traitement en cours',
    totalProgress: 'Progression Totale',
    images: 'images',
    loadingStats: 'Chargement des statistiques...',
    connectingMessage:
      'Connexion au serveur... Les mises à jour en temps réel seront bientôt disponibles.',
    emptyMessage:
      'Aucune image dans la file. Téléchargez des images et ajoutez-les à la file pour la segmentation.',
    addingToQueue: 'Ajout à la file...',
    resegmentSelected: 'Re-segmenter Sélectionnées ({{count}})',
    segmentSelected: 'Segmenter Sélectionnées',
    segmentSelectedWithCount: 'Segmenter Sélectionnées ({{count}})',
    selectNothingTooltip: 'Sélectionnez des images à segmenter',
    segmentMixed:
      'Segmenter {{new}} + Re-segmenter {{resegment}} ({{total}} total)',
    segmentTooltip:
      '{{new}} nouvelles images seront segmentées, {{resegment}} images sélectionnées seront re-segmentées',
    cancelSegmentation: 'Annuler la Segmentation',
    segmentationCancelled: '{{count}} segmentation annulée',
    segmentationCancelled_other: '{{count}} segmentations annulées',
    cancelFailed: "Échec de l'annulation de la segmentation",
    // Cancel All functionality
    cancelAll: 'Tout Annuler',
    cancelAllTooltip: 'Annuler toutes les {{count}} tâche(s) de segmentation',
    confirmCancelAll: 'Annuler Toutes les Segmentations ?',
    confirmCancelAllDescription:
      "Vous êtes sur le point d'annuler {{count}} tâche(s) de segmentation dans tous vos projets.",
    processingTasks: '{{count}} tâche(s) actuellement en cours de traitement',
    queuedTasks: "{{count}} tâche(s) en file d'attente",
    cancelAllWarning:
      'Cette action ne peut pas être annulée. Les tâches annulées devront être resoumises.',
    confirmCancelAllButton: 'Oui, Annuler {{count}} Tâche(s)',
    cancellingAllSegmentations: 'Annulation de toutes les segmentations...',
    allSegmentationsCancelled:
      '{{count}} segmentation(s) annulée(s) avec succès',
    affectedProjects: '{{count}} projet(s) affecté(s)',
    cancelAllFailed: "Échec de l'annulation des segmentations",
    cancelAllError: "Erreur lors de l'annulation des segmentations",
    cancelling: 'Annulation...',
    processingSlots: 'Créneaux de traitement',
    parallel: 'en parallèle',
    users: 'utilisateurs',
    active: 'actif',
    you: 'Vous',
    yourSlot: 'Votre créneau : #{{slot}}',
    concurrentUsers: 'En cours de traitement : {{users}}',
    availableSlots: '{{count}} créneau disponible',
    availableSlots_other: '{{count}} créneaux disponibles',
    yourPosition: 'Votre position',
    estimatedWait: 'Attente est.',
    allSlotsActive:
      'Tous les créneaux de traitement sont actifs – capacité maximale de traitement parallèle atteinte',
    slotAvailable:
      "Créneau disponible ! Position #{{position}} (~{{waitTime}} min d'attente)",
  },
  toast: {
    error: "Une erreur s'est produite",
    success: 'Opération réussie',
    info: 'Information',
    warning: 'Avertissement',
    loading: 'Chargement...',
    failedToUpdate: 'Échec de la mise à jour des données. Veuillez réessayer.',
    fillAllFields: 'Veuillez remplir tous les champs',
    operationFailed: "L'opération a échoué. Veuillez réessayer.",
    unexpectedError: 'Erreur Inattendue',
    somethingWentWrong:
      "Quelque chose s'est mal passé. Veuillez réessayer plus tard.",
    somethingWentWrongPage:
      "Quelque chose s'est mal passé lors du chargement de cette page.",
    returnToHome: "Retour à l'Accueil",
    operationCompleted: 'Opération terminée avec succès',
    dataSaved: 'Données sauvegardées avec succès',
    dataUpdated: 'Données mises à jour avec succès',
    reconnecting: 'Reconnexion au serveur...',
    reconnected: 'Connexion au serveur rétablie',
    connectionFailed: 'Échec du rétablissement de la connexion au serveur',
    segmentationRequested: 'Demande de segmentation soumise',
    segmentationCompleted: "Segmentation d'image terminée",
    segmentationFailed: 'La segmentation a échoué',
    segmentationResultFailed:
      "Échec de l'obtention du résultat de segmentation",
    segmentationStatusFailed:
      'Échec de la vérification du statut de segmentation',
    exportCompleted: 'Exportation terminée avec succès !',
    exportFailed: "L'exportation a échoué. Veuillez réessayer.",
    project: {
      created: 'Projet créé avec succès',
      createFailed: 'Échec de la création du projet',
      deleted: 'Projet supprimé avec succès',
      deleteFailed: 'Échec de la suppression du projet',
      urlCopied: 'URL du projet copiée dans le presse-papiers',
      unshared: 'Projet retiré des partagés',
      notFound: 'Projet introuvable',
      invalidResponse: 'La réponse du serveur était invalide',
      readyForImages: 'est prêt pour les images',
      createdAtRootInstead: 'Projet créé au niveau supérieur',
      moveToFolderFailed:
        "Il n'a pas pu être classé dans le dossier actuel — déplacez-le manuellement.",
      selected: '{{count}} image sélectionnée',
      selected_other: '{{count}} images sélectionnées',
      deleteSelected: 'Supprimer la sélection',
    },
    profile: {
      consentUpdated: 'Préférences de consentement mises à jour avec succès',
      loadFailed: 'Échec du chargement des données de profil',
    },
    upload: {
      failed: "Échec de l'actualisation des images après téléchargement",
      cancelUpload: 'Annuler le téléchargement',
      uploadCancelled: 'Téléchargement annulé',
      uploadCancelledSuccess: 'Téléchargement annulé avec succès',
      redirectingToGallery: "Redirection vers la galerie d'images...",
    },
    segmentation: {
      saved: 'Segmentation sauvegardée avec succès',
      failed: 'Échec de la segmentation',
      deleted: 'Polygone supprimé',
      deletedCount: '{{count}} objets supprimés',
      cannotDeleteVertex:
        'Impossible de supprimer le sommet - le polygone a besoin d’au moins 3 points',
      vertexDeleted: 'Sommet supprimé avec succès',
      joinClassMismatch:
        'Ces polylignes ont des étiquettes différentes et ne peuvent pas être jointes',
      started: 'La segmentation a commencé',
      completed: 'Segmentation terminée avec succès',
      completedWithCount: 'Segmentation terminée ! {{count}} objets trouvés',
      batchStarted: 'Segmentation démarrée pour {{count}} images',
      batchCompleted:
        '✅ {{count}} images segmentées avec succès ({{duration}}s)',
      batchCompletedWithErrors:
        '⚠️ Lot terminé: {{successful}} réussies, {{failed}} échouées ({{duration}}s)',
      noPolygons: 'Aucun polygone de segmentation détecté',
      reloadFailed:
        'Échec du chargement des résultats de segmentation. Veuillez actualiser la page.',
      autosaveFailed:
        'Échec de la sauvegarde automatique - les modifications peuvent être perdues',
    },
    // Multi-channel canvas actions
    multiChannel: {
      allChannelsFailed: "Échec du chargement des canaux d'image",
      someChannelsFailed: "Certains canaux d'image n'ont pas pu être chargés",
    },
  },
  project: {
    // Segmentation-model picker, beside the project-type pill.
    changeSegmentationModel: 'Changer le modèle de segmentation',
    modelChoiceForType: 'Modèles disponibles pour ce type de projet',
    modelOnlyOptionForType: 'Le seul modèle pour ce type de projet',
    modelUpdated: 'Modèle de segmentation mis à jour',
    modelUpdateFailed: 'Impossible de changer le modèle de segmentation',
    selected: '{{count}} image sélectionnée',
    selected_other: '{{count}} images sélectionnées',
    deleteSelected: 'Supprimer la sélection',
    deleteAnnotations: 'Supprimer les annotations',
    addChannel: 'Ajouter un canal',
    manageChannels: 'Gérer les canaux',
    removeChannel: 'Supprimer le canal',
    removeChannelDescription:
      'Supprime le canal des {{frames}} images sélectionnées. Les images par trame sont effacées ; pour un canal ajouté après l’import, elles sont l’unique copie.',
    removeChannelPick: 'Canal à supprimer',
    removeChannelSegSourceWarning:
      'C’est la source de segmentation. Sans elle, la vidéo n’est jamais segmentée, et rien d’autre dans l’application ne le signalera.',
    removeChannelTypeToConfirm: 'Saisissez {{channel}} pour confirmer',
    removeChannelSuccess: '{{channel}} supprimé de {{frames}} image(s)',
    removeChannelNoop:
      'Aucune des images sélectionnées ne possédait {{channel}}',
    removeChannelSegSourceCleared:
      'La vidéo n’a plus de source de segmentation — définissez-en une avant de segmenter à nouveau.',
    removeChannelFailed: 'Impossible de supprimer le canal',
    addChannelSuccess: 'Canal {{channels}} ajouté à {{frames}} image(s)',
    addChannelAlignWarning:
      "L'alignement a échoué sur {{failed}} image(s) sur {{frames}} — seules {{shifted}} ont été recalées. Les canaux n'ont pas pu être corrélés (aucune structure commune) ; les images ont été ajoutées sans décalage.",
    addChannelAlignWarningImplausible:
      "L'alignement a échoué sur {{failed}} image(s) sur {{frames}} — seules {{shifted}} ont été recalées. Un décalage net a été trouvé, mais trop grand pour être plausible ; il a été écarté et les images ont été ajoutées sans décalage. Vérifiez que le canal ajouté provient du même champ de vision et n'est ni rogné ni décalé par rapport à la vidéo cible.",
    addChannelAlignWarningShape:
      "L'alignement a échoué sur {{failed}} image(s) sur {{frames}} — seules {{shifted}} ont été recalées. Le canal ajouté et les images cibles n'ont pas les mêmes dimensions en pixels, ils n'ont donc pas pu être alignés ; les images ont été ajoutées sans décalage.",
    addChannelFailed: "Échec de l'ajout du canal",
    addChannelDialog: {
      title: 'Ajouter un canal',
      description:
        'Ajoutez un canal supplémentaire aux images sélectionnées en téléversant une vidéo/pile ayant le même nombre d’images, ou une seule image appliquée à chaque image sélectionnée.',
      selectionSummary:
        '{{frames}} image(s) dans {{videos}} vidéo(s) sélectionnées.',
      sourceLabel: 'Fichier source (vidéo / pile / image)',
      dropPrompt:
        'Glissez-déposez un fichier ici, ou cliquez pour sélectionner',
      dropInvalidType: 'Type de fichier non pris en charge.',
      dropTooManyFiles: 'Un seul fichier peut être ajouté à la fois.',
      removeFile: 'Retirer le fichier',
      imageHint: 'Image unique → appliquée à chaque image sélectionnée.',
      videoHint:
        'Vidéo/pile → doit comporter exactement {{frames}} image(s) et appartenir à une seule vidéo.',
      nameLabel: 'Nom du canal',
      namePlaceholder: 'p. ex. GFP',
      alignLabel: 'Aligner sur le canal de segmentation',
      alignHint:
        'Recalage par corrélation de phase qui corrige une légère dérive de la platine.',
      multiVideoError:
        'Une vidéo/pile ne peut être ajoutée qu’aux images d’une seule vidéo. Sélectionnez des images d’une seule vidéo ou téléversez une seule image.',
      uploading: 'Téléversement… {{percent}} %',
      adding: 'Ajout…',
      confirm: 'Ajouter un canal',
    },
    annotationsDeleted: 'Annotations supprimées pour {{count}} image(s)',
    annotationsDeleteFailed:
      'Échec de la suppression des annotations pour {{count}} image(s)',
    deleteAnnotationsDialog: {
      title: 'Supprimer les annotations ?',
      description:
        'Cela supprime les annotations de segmentation de {{count}} image(s) sélectionnée(s). Les images sont conservées mais leurs résultats de segmentation sont supprimés. Cette action est irréversible.',
    },
    imagesDeleted: '{{count}} image supprimée',
    imagesDeleted_other: '{{count}} images supprimées',
  },
  export: {
    lostJob:
      'Le serveur ne connaît plus cet export : il a très probablement été interrompu par un redémarrage.',
    lostJobRestarted:
      'Le serveur a redémarré pendant que cet export attendait le suivi des vidéos ; il a été relancé avec les mêmes paramètres.',
    startAgain: 'Relancer',
    // Neurite-only metric controls.
    neuriteMetrics: {
      title: 'Métriques des neurites',
      description:
        'Attribue chaque neurite à un soma et exporte des tableaux par cellule avec le stade de développement, ainsi qu’un tableau Intensity avec l’intensité des somas et des neurites sur chaque canal.',
      classify: 'Filtrer les somas non neuronaux',
      classifyHint:
        'Un classifieur affiné rejette les cônes de croissance et les fragments cellulaires. Les objets rejetés restent dans le tableau avec soma_neuronal = 0.',
      classifyOffWarning:
        'Sans le filtre, un neurite se terminant dans le propre cône de croissance de la cellule ressemble à une connexion entre deux cellules. Les connexions seront surestimées et la moitié de chaque longueur attribuée au mauvais objet.',
    },
    mtKymographs: {
      title: 'Analyse de vitesse par kymographie',
      description:
        'Détecte les particules en mouvement sur un kymographe pour chaque microtubule et exporte leurs vitesses.',
      enable: 'Inclure l’analyse de kymographie',
      velocityMetrics: 'Métriques de vitesse (CSV)',
      segmentedImages: 'Images de kymographe segmentées (PNG)',
      modeKymograph: 'Kymographe (espace × temps)',
      modeProfiles: 'Profils d’intensité (par image)',
      singleFrameHint:
        'Image unique — un kymographe nécessite une série temporelle, seul le profil d’intensité est donc exporté.',
      profilesHint:
        'Exporte un tracé matplotlib de l’intensité en fonction de la position par image, ainsi que le CSV d’intensité.',
      lineWidthLabel: 'Largeur de ligne (px)',
      lineWidthHelp:
        'Largeur de la ligne échantillonnée le long de chaque microtubule, mesurée en travers. 1 échantillonne un seul pixel. S’applique aussi bien aux kymographes qu’aux profils d’intensité.',
      lineReduceLabel: 'Sur la largeur',
      lineReduceHelp:
        'Comment les pixels sur la largeur deviennent une seule valeur. La moyenne correspond à ImageJ ; le maximum est plus lumineux mais biaisé par des pixels chauds isolés.',
      lineReduceMean: 'Moyenne',
      lineReduceMax: 'Maximum',
      minIntensityLabel: 'Intensité minimale de trajectoire',
      minIntensityHelp:
        "Écarter les trajectoires plus faibles que ce nombre d'unités d'intensité brutes au-dessus de leur propre fond. Absolu, donc indépendant de la mise à l'échelle de l'image — mais non comparable entre canaux. Vide conserve tout. Ne s'applique qu'aux trajectoires détectées automatiquement : les modifications de kymographe enregistrées sont exportées telles qu'enregistrées.",
      trackedSelectionNotice:
        'Pour les vidéos suivies, la sélection décide seulement quelles vidéos sont exportées ; leurs kymographes utilisent toujours toutes les images. Sélection partielle : {{videos}}.',
    },
    mt: {
      sectionTitle: 'Métriques des microtubules',
      sectionDescription:
        "Longueur, aire et intensité par canal de chaque MT à partir du fichier ND2/TIFF d'origine. Corrigé par la médiane du fond (en dehors du masque MT dilaté).",
      intensityNote:
        "L'intensité du signal par canal — y compris l'intensité sommée (intégrée) — est toujours calculée pour chaque canal et écrite dans la feuille de métriques. Aucune sélection n'est nécessaire.",
      wideNote:
        'Chaque canal a sa propre ligne dans metrics.csv (voir la colonne « channel »). Le fichier compagnon metrics_wide.csv — une feuille supplémentaire dans metrics.xlsx — place tous les canaux du même microtubule sur une seule ligne, avec un jeu de colonnes par canal.',
      thicknessLabel: 'Épaisseur du MT (px)',
      thicknessHelp:
        "Largeur de la bande d'échantillonnage le long de chaque polyligne. 5 px correspond au diamètre typique des microtubules en grand champ 100×.",
      marginLabel: 'Marge du fond (× épaisseur)',
      marginHelp:
        "Exclut du fond les pixels situés dans ce rayon (épaisseur × multiplicateur) d'un MT. Plus élevé = plus conservateur.",
    },
    advancedExport: 'Export Avancé',
    advancedOptions: "Options d'Exportation Avancées",
    configureSettings:
      "Configurez vos paramètres d'exportation pour créer un package de données complet",
    general: 'Général',
    visualization: 'Visualisation',
    exportContents: "Contenu d'Exportation",
    selectContent:
      'Sélectionnez les types de contenu à inclure dans votre exportation',
    includeOriginal: 'Inclure les images originales',
    includeVisualizations:
      'Inclure les visualisations avec polygones numérotés',
    includeDocumentation: 'Inclure la documentation et les métadonnées',
    selectedImages: 'Images Sélectionnées',
    imagesSelected: '{{count}} sur {{total}} images sélectionnées',
    selectAll: 'Tout Sélectionner',
    allSelected: 'Toutes les {{count}} images sélectionnées',
    selectAllProject: 'Sélectionner Toutes les {{count}} images',
    selectNone: 'Ne Rien Sélectionner',
    imageSelection: "Sélection d'Images",
    chooseImages: "Choisissez quelles images inclure dans l'exportation",
    searchImages: 'Rechercher des images...',
    sortBy: 'Trier par',
    sortOptions: {
      date: 'Date',
      name: 'Nom',
      status: 'Statut',
    },
    showingImages: 'Affichage {{start}}-{{end}} sur {{total}}',
    noImagesFound: 'Aucune image trouvée',
    qualitySettings: 'Paramètres de Qualité',
    imageQuality: "Qualité d'Image",
    compressionLevel: 'Niveau de Compression',
    outputResolution: 'Résolution de Sortie',
    colorSettings: 'Paramètres de Couleur',
    backgroundColor: "Couleur d'Arrière-plan",
    strokeColor: 'Couleur de Trait',
    strokeWidth: 'Épaisseur de Trait',
    fontSize: 'Taille de Police',
    showNumbers: 'Afficher les numéros de polygones',
    showLabels: 'Afficher les étiquettes',
    scaleConversion: "Conversion d'Échelle",
    pixelToMicrometerScale: 'Taille du Pixel',
    scaleDescription:
      'Spécifiez combien de micromètres un pixel représente pour convertir les mesures',
    scaleMicrotubuleHint:
      'Pour les vidéos de microtubules, chaque vidéo utilise la taille de pixel enregistrée dans son propre fichier, et cette valeur ne sert qu’aux vidéos qui n’en ont pas. Une valeur saisie ici la remplace pour toutes les vidéos dans les feuilles de métriques ; les kymographes conservent la taille propre à chaque vidéo.',
    scalePlaceholder: 'ex. 0,5 (1 pixel = 0,5 µm)',
    scaleUnit: 'µm/pixel',
    scaleWarning:
      "Remarque: Valeur d'échelle supérieure à 1 µm/pixel indique un très faible grossissement. Veuillez vérifier.",
    outputSettings: 'Paramètres de Sortie',
    exportFormatsLabel: "Formats d'exportation",
    exportFormats: {
      yolo: 'Format YOLO',
      excel: 'Format Excel',
      json: 'Format JSON',
    },
    // Progress panel specific
    title: "Progression d'Exportation",
    readyToDownload: 'Export prêt pour téléchargement',
    fallbackMode: 'Mode de sondage',
    fallbackMessage:
      'Utilisation du sondage pour les mises à jour de progression en raison de problèmes de connexion',
    exportToZip: 'Exporter vers archive ZIP',
    generateExcel: 'Générer les métriques Excel',
    includeCocoFormat: 'Inclure les annotations au format COCO',
    includeJsonMetadata: 'Inclure les métadonnées JSON',
    microtubuleAnnotationsNote:
      'Les projets de microtubules exportent les annotations au format ImageJ RoiSet + CVAT 1.1 (toujours inclus), chacune portant la classe de type de tubuline. COCO/YOLO/JSON ne sont pas utilisés pour les microtubules.',
    preparing: "Préparation de l'exportation...",
    processing: 'Traitement {{current}} sur {{total}}',
    processingExport: 'Traitement...',
    packaging: 'Création du package...',
    completed: 'Exportation terminée',
    downloading: 'Téléchargement...',
    cancelling: 'Annulation...',
    cancelled: 'Exportation annulée',
    cancelExport: "Annuler l'exportation",
    connected: 'Connecté',
    disconnected: 'Déconnecté',
    reconnecting: 'Reconnexion...',
    startExport: "Démarrer l'Exportation",
    cancel: 'Annuler',
    download: 'Télécharger',
    retry: 'Réessayer',
    close: 'Fermer',
    exportError: "L'exportation a échoué",
    exportFailed: 'Exportation échouée',
    exportComplete: 'Exportation terminée',
    metricsExportComplete: 'Exportation des métriques terminée',
    connectionError: "Connexion perdue pendant l'exportation",
    serverError: 'Erreur serveur survenue',
    invalidSelection: 'Veuillez sélectionner au moins une image',
    noData: "Aucune donnée disponible pour l'exportation",
    segmentationData: 'Données de segmentation',
    spermMetrics: 'Métriques des spermatozoïdes',
    cocoFormat: 'Format COCO',
    cocoFormatTitle: 'Export format COCO',
    downloadJson: 'Télécharger JSON',
    formatsTab: 'Formats',
  },
  imageDeleted: 'Image supprimée avec succès',
  deleteImageFailed: "Échec de la suppression de l'image",
  deleteImageError: "Erreur lors de la suppression de l'image",
  imageAlreadyProcessing: "L'image est déjà en cours de traitement",
  processImageFailed: "Échec du traitement de l'image",
  exportDialog: {
    title: "Options d'Exportation",
    includeMetadata: 'Inclure les métadonnées',
    includeSegmentation: 'Inclure la segmentation',
    includeObjectMetrics: "Inclure les métriques d'objets",
    exportMetricsOnly: 'Exporter uniquement les métriques (XLSX)',
    selectImages: 'Sélectionner les images à exporter',
    selectAll: 'Sélectionner Tout',
    selectNone: 'Désélectionner Tout',
    noImagesAvailable: 'Aucune image disponible',
  },
  docs: {
    // En-tête
    badge: 'Documentation',
    title: 'Documentation SpheroSeg',
    subtitle:
      'Tout ce que fait la plateforme, pour les sept types de projet — avec recherche',
    backTo: 'Retour à {{page}}',

    // Recherche
    search: {
      placeholder: 'Rechercher dans la documentation…',
      hint: 'Appuyez sur / pour rechercher. Les sections correspondantes sont filtrées et surlignées.',
      results: '{{count}} section(s) correspondante(s)',
      noResults: 'Aucun résultat',
      noResultsHint:
        'Essayez une requête plus courte, ou un terme comme « canal », « kymographe », « export » ou « seuil ».',
      clear: 'Effacer la recherche',
    },

    // Navigation
    navigation: 'Navigation',
    nav: {
      introduction: 'Introduction',
      gettingStarted: 'Premiers pas',
      projectTypes: 'Types de projet',
      uploadingImages: 'Importer des données',
      videosChannels: 'Vidéos et canaux',
      modelSelection: 'Modèles',
      segmentationProcess: 'Segmentation',
      segmentationEditor: 'Éditeur',
      kymographs: 'Éditeur de kymographes',
      exportFeatures: 'Export',
      automatedEssays: 'Essais automatisés',
      segmenter: 'Segmenter',
      sharedProjects: 'Partage',
      publicApi: 'API publique',
      troubleshooting: 'Dépannage',
    },

    // Introduction
    introduction: {
      title: 'Introduction',
      whatIs: 'Qu’est-ce que SpheroSeg ?',
      description:
        'SpheroSeg est une plateforme de segmentation et de mesure assistées par IA d’images de microscopie et de vidéos accélérées. Elle propose sept types de projet appuyés sur treize modèles de segmentation, un éditeur de polygones et de polylignes, un suivi des microtubules d’une image à l’autre et une chaîne d’export par lots.',
      developedBy:
        'La plateforme a été développée par Ing. Michal Průšek, doctorant à la Faculté des sciences nucléaires et de génie physique de l’Université technique tchèque de Prague et chercheur à l’Institut de théorie de l’information et d’automatisation de l’Académie tchèque des sciences (ÚTIA), sous la direction de l’Ing. Adam Novozámský, Ph.D., et du Prof. Ing. Filip Šroubek, Ph.D., DSc., en collaboration avec des chercheurs de l’Institut de biochimie et de microbiologie de l’UCT Prague.',
      addresses:
        'Tout est parti du problème difficile de délimiter les contours des sphéroïdes en microscopie ; la plateforme couvre aujourd’hui aussi les sphéroïdes en désagrégation, les tests de cicatrisation, la morphologie des spermatozoïdes, les séquences de microtubules, les microcapsules et les neurones en culture — chacun avec son modèle, ses mesures et son format d’export.',
    },

    // Premiers pas
    gettingStarted: {
      title: 'Premiers pas',
      accountCreation: 'Créer un compte',
      accountDescription:
        'L’inscription est ouverte : il n’y a pas de file d’attente de validation. Un compte regroupe vos projets, vos images et vos résultats.',
      accountSteps: {
        step1: 'Rendez-vous sur la page d’inscription',
        step2: 'Saisissez votre adresse e-mail et choisissez un mot de passe',
        step3: 'Complétez votre profil avec votre nom et votre établissement',
        step4:
          'Changez de langue avec l’icône de langue à côté de votre profil dans l’en-tête (aussi dans les Paramètres, avec le thème) — le modèle de segmentation se choisit par projet',
      },
      firstProject: 'Votre premier projet',
      projectDescription:
        'Un projet contient des images et les segmentations qui en découlent. Son type détermine les modèles disponibles, ce qu’affiche l’éditeur et la façon dont les résultats sont exportés : choisissez-le donc à bon escient. Pour le retrouver, tapez son nom dans le champ de recherche au-dessus de la galerie : la recherche porte sur tous les dossiers à la fois, sans tenir compte de la casse ni des accents.',
      projectSteps: {
        step1: 'Depuis le tableau de bord, cliquez sur « Nouveau projet »',
        step2: 'Saisissez un nom et, si vous le souhaitez, une description',
        step3:
          'Choisissez le type de projet correspondant à votre échantillon : il est obligatoire et aucun n’est présélectionné (voir Types de projet ci-dessous)',
        step4: 'Cliquez sur « Créer le projet », puis importez vos données',
      },
    },

    // Types de projet
    projectTypes: {
      title: 'Types de projet',
      description:
        'Chaque projet a un type, choisi à sa création. Ce n’est pas une simple étiquette : il détermine les modèles disponibles, la géométrie produite, les panneaux affichés par l’éditeur et les fichiers obtenus à l’export.',
      types: {
        spheroid: {
          name: 'Sphéroïdes (standard)',
          bestFor:
            'Pour : sphéroïdes cellulaires en fond clair ou contraste de phase. Le seul type offrant un choix de modèle — cinq au total.',
          output: 'Résultat : polygones fermés avec trous éventuels.',
        },
        spheroidInvasive: {
          name: 'Sphéroïdes en désagrégation',
          bestFor:
            'Pour : sphéroïdes se dispersant dans une matrice. Le chiffre clé est la fraction hors noyau (Index B) ; l’indice de désagrégation ancré au noyau est exporté à côté.',
          output:
            'Résultat : polygones fermés ; le noyau dense est prédit comme classe à part et dessiné en vert.',
        },
        wound: {
          name: 'Cicatrisation',
          bestFor:
            'Pour : séquences accélérées de tests de rayure. Ajoute une courbe de fermeture sur toute la série.',
          output:
            'Résultat : polygones fermés couvrant la plaie ouverte, plus une feuille donnant l’aire de la plaie au cours du temps et son graphique.',
        },
        sperm: {
          name: 'Spermatozoïdes',
          bestFor:
            'Pour : morphologie des spermatozoïdes, mesurée par parties de chaque cellule — tête, pièce intermédiaire et flagelle avec le modèle par défaut, ou seulement tête et flagelle avec le modèle en deux parties.',
          output:
            'Résultat : polylignes ouvertes portant une classe de partie et un identifiant d’instance, en vert, orange et cyan.',
        },
        microtubules: {
          name: 'Microtubules',
          bestFor:
            'Pour : séquences IRM de microtubules, avec suivi d’une image à l’autre, intensité par canal et kymographes.',
          output:
            'Résultat : polylignes ouvertes avec un identifiant de piste stable ; exportées en ROI ImageJ et CVAT plutôt qu’en COCO ou YOLO.',
        },
        microcapsule: {
          name: 'Microcapsules',
          bestFor:
            'Pour : microcapsules rondes en fond clair, y compris lorsqu’elles se touchent.',
          output:
            'Résultat : un polygone fermé par capsule. Les capsules coupées par le bord de l’image sont exclues des mesures.',
        },
        neurite: {
          name: 'Neurites et somas',
          bestFor:
            'Pour : neurones en culture en microscopie de fluorescence. Il y a deux modèles : le modèle par défaut lit le seul canal tubuline ; le modèle classique segmente une fusion des canaux que vous cochez, pour les images où une cellule n’est visible que lorsque plusieurs canaux sont pris ensemble. La question est de savoir quelle part de la cellule est le corps et quelle part les prolongements.',
          output:
            'Sortie : polygones fermés en deux classes — soma (le corps cellulaire) et neurite (les prolongements) — tracés en magenta et en cyan. L’export mesure chaque cellule ainsi que l’intensité des somas et des neurites sur chaque canal.',
        },
      },
      note: 'Choisissez le type avant d’importer.',
      noteText:
        'La compatibilité des modèles suit le type de projet : le modifier après coup signifie que les résultats existants ne pourront plus être recalculés avec le modèle qui les a produits.',
    },

    // Importer des données
    uploadImages: {
      title: 'Importer des données',
      description:
        'La plateforme accepte aussi bien des images isolées que des données accélérées. Une vidéo, un fichier ND2 ou un TIFF multipage devient un conteneur comportant une entrée par image.',
      formats: 'Formats acceptés et limites',
      formatsTable: {
        kind: 'Type',
        extensions: 'Formats',
        limit: 'Taille maximale',
        imagesLabel: 'Images isolées',
        imagesLimit: '20 Mo par fichier',
        videosLabel: 'Vidéos et piles',
        videosLimit: '100 Go par fichier',
      },
      methods: 'Comment importer',
      methodsDescription: 'Trois moyens équivalents :',
      methodsList: {
        dragDrop: 'Glissez-déposez les fichiers sur la zone d’import',
        browse: 'Cliquez sur la zone d’import pour parcourir vos fichiers',
        batch:
          'Déposez un dossier entier : il est parcouru récursivement, jusqu’à 10 000 fichiers par lot',
        autoSegment:
          'Cochez « Segmenter automatiquement après l’import » pour tout mettre en file dès l’arrivée',
      },
      tiffNote: 'Un TIFF peut être l’un ou l’autre.',
      tiffNoteText:
        'Un TIFF est traité comme une pile lorsqu’il dépasse 20 Mo ou qu’il contient réellement plusieurs pages : l’en-tête du fichier est inspecté, si bien qu’un petit TIFF multicanal est lui aussi traité correctement. Seule exception : un TIFF couleur (RVB) d’une seule page est une photographie et reste une image ordinaire quelle que soit sa taille, jusqu’à 512 Mo.',
      note: 'Pour de meilleurs résultats :',
      noteText:
        'veillez à un bon contraste entre l’objet et le fond, et à ce que le fichier porte sa calibration de pixel si vous voulez des mesures en micromètres. L’import d’une vidéo est une seule longue requête — le transfert et l’extraction des images se font ensemble, un gros fichier ND2 prend donc du temps.',
    },

    // Vidéos et canaux
    videosChannels: {
      title: 'Vidéos, images et canaux',
      description:
        'Les données accélérées et multicanales ont leur propre traitement : un conteneur pour l’enregistrement, une entrée par image et une liste de canaux que vous pilotez depuis l’éditeur.',
      containers: 'Conteneurs et images',
      containerFacts: {
        frames:
          'Un import donne un conteneur et une entrée par image ; dans l’interface, les images sont numérotées à partir de 1. L’éditeur de kymographes numérote lui aussi les images à partir de 1, comme le compteur d’images de l’éditeur vidéo, tandis que les colonnes start_frame et end_frame de l’export des kymographes sont des indices d’image comptés à partir de 0 ; supprimer une image décale les numéros des images suivantes dans l’éditeur, mais pas ces indices.',
        hidden:
          'Le conteneur lui-même n’apparaît jamais dans la galerie et n’est jamais segmenté : seules les images le sont.',
        positions:
          'Un fichier ND2 acquis à plusieurs positions de platine donne une entrée de projet par position.',
        calibration:
          'La taille du pixel et l’intervalle entre images sont lus dans le fichier lorsqu’ils y figurent, et servent à convertir automatiquement les mesures.',
      },
      channels: 'Canaux',
      channelsDescription:
        'Chaque canal est stocké comme sa propre image pour chaque instant. Un seul canal peut être la source de segmentation, celui que le modèle lit.',
      channelControls: {
        visibility: 'Une case à cocher inclut le canal dans la vue composite',
        color:
          'Une pastille de couleur définit sa teinte dans la superposition',
        rename: 'Un double-clic sur le nom permet de le renommer',
        opacity: 'Un curseur règle son opacité de 0 à 100 %',
        source: 'La source de segmentation est marquée « ● src »',
      },
      sourceNote: 'Vérifiez la source de segmentation.',
      sourceNoteText:
        'Lorsqu’aucun nom de canal n’est reconnaissable, aucune source n’est marquée et le premier canal est utilisé. Pour les microtubules, cela compte : le modèle ne fonctionne qu’en IRM, le pointer vers un canal de fluorescence produit donc des polylignes convaincantes sans rien dessous.',
      windowLevel: 'Afficher des données 16 bits',
      windowLevelDescription:
        'Les images à grande profondeur de bits sont ajustées à l’affichage par les curseurs Min et Max, complétés par Luminosité et Contraste. Au-dessus, un histogramme du canal actif partage l’axe des curseurs et trace la fenêtre sur les données, et Auto ajuste Min et Max à l’image courante comme l’Auto d’ImageJ ; chaque nouvel appui sature davantage. La fenêtre est propre à chaque canal, et non partagée : un canal s’ajuste automatiquement à ses propres données la première fois que vous le voyez, conserve ensuite vos bornes et n’élargit sa plage que lorsque des images plus lumineuses arrivent. Min, Max, Luminosité et Contraste sont mémorisés pour chaque image (une vidéo compte comme une seule image) et pour votre compte, sans enregistrer : l’image s’ouvre telle que vous l’avez laissée, même après un rechargement ou sur un autre ordinateur. Les canaux que vous n’avez jamais réglés continuent de s’ajuster automatiquement, et Réinitialiser ramène l’image à l’ajustement automatique. Les couleurs et opacités des canaux sont également mémorisées. Lisser l’image, en haut de la carte Affichage, fond les pixels voisins lors du zoom ; désactivez-le pour voir chaque pixel de l’image comme un carré net. Ce réglage est mémorisé dans ce navigateur et Réinitialiser n’y touche pas.',
      navigation: 'Se déplacer dans les images',
      keys: {
        step: 'Image précédente / suivante',
        play: 'Lecture ou pause — 10 images par seconde fixes, arrêt à la dernière image',
      },
      mtExtras: 'En plus pour les projets microtubules',
      mtExtrasList: {
        registration:
          'Recalage des canaux à l’import : aligne chaque canal sur le premier par une translation de pixels entiers, sans aucune interpolation.',
        addChannel:
          'Ajouter un canal : rattache après coup un canal supplémentaire aux images sélectionnées, soit une image apposée sur toutes, soit une vidéo appariée image par image.',
        tracking:
          'Le suivi d’une image à l’autre se lance automatiquement dès que toutes les images sont terminées et donne à chaque filament une identité et une couleur stables. Auparavant, chaque image segmentée depuis la page du projet est décodée une fois de plus avec les courbes de ses deux images voisines, pour qu’un filament soit découpé de la même façon d’une image à l’autre ; une image que vous avez modifiée, ou re-segmentée dans l’éditeur, reste telle quelle.',
        kymographs:
          'Dès qu’une vidéo a des microtubules suivis, la page du projet propose une vue Kymographes et l’éditeur vidéo un bouton Kymographes qui ouvre l’éditeur de kymographes.',
        flatField:
          'Éclairage inégal (flat field), question posée au téléversement : après le dépôt d’un .nd2 ou .tif dans un projet de microtubules, l’application demande s’il faut le corriger. Pour répondre oui, il faut une image d’une solution fluorescente pour chaque canal fluorescent, mise au point sur le verre et prise avec le même objectif, le même laser, le même angle TIRF et le même grossissement, sur la même partie du capteur (ou une plus grande si les deux fichiers sont des .nd2 : une image du capteur entier convient alors à tous les recadrages). Les images elles-mêmes sont alors corrigées, une seule fois et définitivement, de sorte que l’aspect et la mesure d’un filament dans un coin se rapprochent nettement de ceux du même filament au centre (sans correction, les coins paraissent jusqu’à environ 40 % plus sombres), et l’éditeur, la segmentation, les kymographes et les exports utilisent les images corrigées. Les données originales sont conservées telles qu’elles ont été enregistrées. L’image de solution est nécessaire car une image TIRF brute semble uniformément éclairée : environ 90 % de chaque pixel est l’offset de la caméra, et l’inégalité tient dans les quelques comptes au-dessus. Sans référence, rien n’est corrigé ; l’IRM, les canaux ajoutés, les images fixes et les vidéos importées en .mp4 ou .avi (images encodées, pas les comptes de la caméra) ne le sont jamais. Une référence d’une autre raie laser, trop faible pour un profil fiable, prise avec une autre caméra, un autre grossissement ou une autre partie du capteur, avec une bulle ou un bord de chambre, ou saturée n’est pas utilisée, et la carte de téléversement dit pourquoi.',
      },
    },

    // Modèles
    modelSelection: {
      title: 'Modèles',
      description:
        'Treize modèles, chacun rattaché aux types de projet pour lesquels il a été conçu. Le sélecteur ne propose que des modèles compatibles : les projets sphéroïdes standard choisissent parmi cinq, les projets spermatozoïdes et les projets neurites et somas entre deux chacun, et tous les autres types n’en ont qu’un.',
      spheroidModels: 'Modèles pour sphéroïdes — à vous de choisir',
      specialisedModels: 'Modèles spécialisés — liés à un type de projet',
      models: {
        hrnet: {
          name: 'HRNet (équilibré)',
          inferenceTime: 'Environ 0,20 s par image',
          bestFor:
            'Idéal pour : un point de départ équilibré quand les contours et la vitesse comptent autant.',
          description:
            'Conserve une branche haute résolution dans tout le réseau au lieu d’encoder puis de décoder, ce qui préserve le détail des contours.',
        },
        cbam: {
          name: 'CBAM-ResUNet (précis)',
          inferenceTime: 'Environ 0,38 s par image',
          bestFor:
            'Idéal pour : les figures de publication et les contours difficiles, pour environ le double du coût de HRNet.',
          description:
            'U-Net résiduel avec attention de canal et attention spatiale à chaque étage — les contours les plus précis des cinq.',
        },
        unet: {
          name: 'UNet (le plus rapide)',
          inferenceTime: 'Environ 0,18 s par image',
          bestFor:
            'Idéal pour : les gros lots, quand le débit compte plus que le dernier pour cent de précision.',
          description:
            'Un U-Net simple entraîné sur le jeu de données SpheroHQ et optimisé pour le débit.',
        },
        segformer: {
          name: 'SegFormer',
          inferenceTime: 'Environ 0,20 s par image',
          bestFor:
            'Idéal pour : la meilleure précision mesurée sur les sphéroïdes en fond clair — 93 % d’IoU.',
          description:
            'Fondé sur un transformeur (SegFormer-B0) : encodeur hiérarchique et décodeur léger entièrement en MLP.',
        },
        mamba: {
          name: 'Mamba-UNet',
          inferenceTime: 'Environ 0,24 s par image',
          bestFor:
            'Idéal pour : des images éloignées des données d’entraînement — autre laboratoire, optique inconnue, traitement médicamenteux ou morphologies inhabituelles.',
          description:
            'U-Net doté d’un goulet d’étranglement à espace d’états bidirectionnel, retenu pour sa robustesse hors distribution.',
        },
        disintegration: {
          name: 'Désagrégation des sphéroïdes',
          inferenceTime:
            'Environ 0,70 s par image · pas de seuil : la décision est un argmax',
          bestFor: 'Utilisé par : les projets de sphéroïdes en désagrégation.',
          description:
            "UNet++ à encodeur EfficientNet-B5 prédisant trois classes : fond, couronne et noyau dense. Le noyau est prédit directement plutôt que déduit, et c’est ce qui rend fiables la fraction hors noyau et l’indice de désagrégation. Lorsque la taille de pixel de l'image est connue — par son fichier ou l'en-tête du projet — et comprise entre 0,64 et 2,56 µm/px, l'image est rééchantillonnée aux 1,28 µm/px auxquels le modèle a été validé, et les contours sont reportés sur votre image.",
        },
        wound: {
          name: 'Cicatrisation',
          inferenceTime: 'Environ 0,03 s par image',
          bestFor: 'Utilisé par : les projets de cicatrisation.',
          description:
            'U-Net à encodeur MiT-B5 pour la segmentation binaire de la plaie, 90 % d’IoU sur un jeu de test externe. Il travaille en interne en 256×256 puis rééchantillonne, d’où sa rapidité et le lissage des détails fins de bord.',
        },
        sperm: {
          name: 'Morphologie des spermatozoïdes',
          inferenceTime: 'Environ 0,30 s par image',
          bestFor:
            'Utilisé par : les projets spermatozoïdes, par défaut. Mesure trois parties par cellule — tête, pièce intermédiaire et flagelle.',
          description:
            'Segmentation d’instances multiclasse produisant tête, pièce intermédiaire et flagelle directement sous forme de polylignes, par extraction du squelette plutôt que par taches seuillées.',
        },
        spermTwoPart: {
          name: 'Morphologie des spermatozoïdes (tête + flagelle)',
          inferenceTime:
            'Environ 0,30 s par image — le même traitement que Morphologie des spermatozoïdes',
          bestFor:
            'Utilisé par : les projets spermatozoïdes, si vous le choisissez à la place du modèle par défaut. Pour le matériel annoté et mesuré uniquement en tête et flagelle, sans pièce intermédiaire distincte.',
          description:
            'La même architecture que Morphologie des spermatozoïdes, affinée à partir de ce modèle sur des spermatozoïdes annotés uniquement en tête et flagelle. Chaque cellule est restituée sous forme de deux polylignes — la tête, qui couvre ici toute la partie hélicoïdale, raccordée au flagelle — si bien que la limite entre tête et flagelle est apprise, et non obtenue en rattachant la pièce intermédiaire à une partie voisine.',
        },
        microtubule: {
          name: 'Microtubules (V16)',
          inferenceTime:
            'Environ 0,6–2,5 s par image · seuil fixé à 0,995 et non modifiable',
          bestFor:
            'Utilisé par : les projets microtubules. Images IRM uniquement.',
          description:
            'Un réseau nnU-Net ResEnc-M prédit le premier plan des filaments, puis un séparateur borné en courbure le découpe en lignes médianes individuelles, en résolvant chaque croisement sous une contrainte stricte de courbure. Entraîné uniquement sur des images synthétiques. Le temps de calcul croît avec le nombre de filaments, pas seulement avec la taille de l’image.',
        },
        microcapsule: {
          name: 'Microcapsules',
          inferenceTime: 'Environ 0,30 s par image',
          bestFor: 'Utilisé par : les projets microcapsules.',
          description:
            'Un U-Net compact distillé de Meta SAM 3, avec une ligne de partage des eaux pour séparer les capsules qui se touchent. Les capsules coupées par le bord de l’image sont signalées et écartées des mesures.',
        },
        neuriteSoma: {
          name: 'Neurite / soma',
          inferenceTime:
            'Environ 12 s pour une image de 2048 × 2048 · pas de seuil : la décision est un argmax',
          bestFor:
            'Utilisé par : les projets neurites et somas. Fluorescence uniquement, canal tubuline.',
          description:
            "Un ensemble de trois plis de nnU-Net v2 ResEnc-M, moyennés dans l'espace des logits, avec augmentation par miroir à l'inférence et un terme topologique clDice qui maintient les prolongements fins connectés plutôt que fragmentés. Dice sur données réservées : 0,832 neurite / 0,915 soma. Entraîné sur des données confocales Leica à environ 0,180 µm/px ; à la moitié de cette taille de pixel, chaque soma revient généralement coupé en deux, validez donc d'abord les comptages de somas.",
        },
        neuriteSomaMerged: {
          name: 'Neurite / soma (canaux fusionnés)',
          inferenceTime:
            'Environ 2,6 s pour une image de 1024 × 1024 · pas de seuil : un argmax décide',
          bestFor:
            'Utilisé par : les projets neurites et somas, lorsque vous le choisissez. Pour les images de fluorescence où une cellule apparaît lorsque plusieurs canaux sont pris ensemble, avec un marquage raisonnablement intense.',
          description:
            'Un ensemble de quatre folds de nnU-Net v2 ResEnc-M, moyenné dans l’espace des logits avec augmentation par miroir à l’inférence. Avant de segmenter, vous cochez un ou plusieurs canaux ; chacun est normalisé par son propre bruit de fond et ils sont fusionnés par maximum pixel à pixel en une image en niveaux de gris, celle que voit le réseau. Entraîné sur 15 images corrigées à la main, provenant de quatre puits, à environ 0,18 µm/px. Chaque puits a été réservé une fois : Dice 0,843 neurite / 0,879 soma. C’est le score d’un fold ; pour l’ensemble complet, il ne reste aucune image réservée. Sur un marquage faible, il ne trouve qu’une partie des neurites et souvent aucun soma : vérifiez donc ces images dans l’éditeur. Il marque aussi comme somas de grands corps cellulaires désordonnés qu’un annotateur a pu laisser de côté.',
        },
      },
      howToSelect: 'Choisir un modèle',
      selectionSteps: {
        step1:
          'Ouvrez un projet — le modèle se trouve en haut, juste à droite du type de projet',
        step2:
          'Le sélecteur ne propose que les modèles que ce type de projet peut exécuter, et démarre sur le plus précis',
        step3:
          'Sélectionnez les images puis cliquez sur Segmenter ; le modèle du projet est utilisé',
        step4:
          'Le seuil de détection est fixe pour chaque modèle, et deux modèles n’en ont aucun car ils décident par argmax : il n’y a rien à régler à chaque exécution',
        step5:
          'Sur une vidéo multicanale, choisissez le canal que le modèle doit lire',
        step6:
          'Seul le propriétaire du projet peut changer le modèle ; les collaborateurs segmentent avec son choix',
      },
      thresholdNote: 'Les seuils de détection sont fixes pour chaque modèle.',
      thresholdNoteText:
        'Il n’existe aucun réglage de seuil dans l’interface : chaque modèle qui utilise un seuil applique la coupure avec laquelle il a été validé — celle des microtubules étant 0,995 — et deux modèles (Désagrégation des sphéroïdes, Neurite / soma) n’en ont aucun : ils décident par argmax. Le modèle classique pour les neurites n’a pas de réglage non plus : il tire sa coupure du bruit de chaque image. Abaisser un seuil ne trouve pas davantage d’objets réels : il en trouve davantage avec des indices plus faibles, et sur un canal non IRM la sortie microtubules ne suit l’image à aucun réglage. S’il manque des détections, vérifiez plutôt le canal d’entrée.',
      tip: 'Astuce :',
      tipText:
        'Commencez par le modèle par défaut. Passez à CBAM-ResUNet quand les contours comptent plus que la vitesse, et à Mamba-UNet quand vos images ne ressemblent au jeu d’entraînement de personne.',
    },

    // Processus de segmentation
    segmentationProcess: {
      title: 'Le processus de segmentation',
      description:
        'La segmentation s’exécute en arrière-plan via une file d’attente : vous pouvez continuer à travailler pendant qu’un lot est traité. La progression s’affiche en direct.',
      queueBased: 'Traitement par file d’attente',
      queueDescription: 'La file est conçue pour les gros lots :',
      queueFeatures: {
        realTime:
          'État en direct : la progression arrive par WebSocket, doublée d’un relevé HTTP pour qu’une coupure ne bloque jamais une tâche',
        batch: 'Traitement par lots : jusqu’à 10 000 images en un seul envoi',
        priority:
          'Ordonnancement équitable : les utilisateurs récemment servis passent derrière, afin qu’une longue vidéo ne monopolise pas le GPU',
        recovery:
          'Reprise : le travail interrompu est réessayé plutôt que perdu, avec l’erreur signalée',
      },
      workflow: 'Le déroulé',
      workflowSteps: {
        step1: 'Importez vos images ou vidéos dans un projet',
        step2:
          'Sélectionnez les images à traiter, ou aucune pour toutes les traiter',
        step3:
          'Cliquez sur Segmenter — le modèle du projet est utilisé, il n’y a rien à choisir',
        step4:
          'Sur une vidéo multicanale, choisissez le canal que le modèle doit lire',
        step5: 'Suivez la progression sur les indicateurs d’état',
        step6:
          'Ouvrez n’importe quelle image dans l’éditeur pour vérifier et corriger le résultat',
      },
      polygonTypes: 'Ce que produisent les modèles',
      polygonDescription: 'Deux sortes de géométrie, selon le modèle :',
      polygonTypesList: {
        external:
          'Polygones externes : le contour de l’objet — sphéroïdes, plaies, capsules',
        internal:
          'Polygones internes : les trous à l’intérieur d’un objet, retranchés de son aire',
        polyline:
          'Polylignes : tracés ouverts ayant une longueur mais pas d’aire, produits par les modèles microtubules et spermatozoïdes',
      },
      processingNote: 'Le temps de traitement dépend du modèle :',
      processingTimes:
        'le modèle de cicatrisation prend environ 0,03 s par image et les modèles de sphéroïdes 0,2 à 0,4 s, tandis que le modèle de microtubules demande environ 0,6–2,5 s par image, car séparer les filaments un à un est la partie coûteuse.',
    },

    // Éditeur
    segmentationEditor: {
      title: 'L’éditeur de segmentation',
      description:
        'C’est là que vous vérifiez et corrigez les résultats. Des modes d’édition (certains seulement dans les types de projet qu’ils servent), un pilotage complet au clavier et des panneaux qui changent selon le type de projet.',
      editingModes: 'Modes d’édition',
      modes: {
        view: {
          title: 'Vue (V)',
          description:
            'Sélectionner, déplacer et zoomer. Cliquer sur une forme la sélectionne et bascule en Édition des sommets.',
        },
        editVertices: {
          title: 'Édition des sommets (E)',
          description:
            'Faites glisser les sommets pour affiner un contour. Un clic droit supprime un sommet. Nécessite une forme sélectionnée.',
        },
        addPoints: {
          title: 'Ajout de points (A)',
          description:
            'Insère des sommets, prolonge une polyligne par son extrémité la plus proche, ou raccorde deux polylignes bout à bout. Nécessite une forme sélectionnée.',
        },
        createPolygon: {
          title: 'Créer un polygone (N)',
          description:
            'Cliquez les sommets d’une forme fermée ; un clic près du premier point la referme. Trois points au minimum.',
        },
        createPolyline: {
          title: 'Créer une polyligne (P)',
          description:
            'Cliquez un tracé ouvert pour un microtubule ou une partie de spermatozoïde. Terminez par Entrée ou un double-clic.',
        },
        sliceMode: {
          title: 'Découper (S)',
          description:
            'Coupe une forme avec une ligne définie par deux clics. Fonctionne sur les polygones fermés comme sur les polylignes. La plus grande moitié reste la forme d’origine (avec sa piste, si elle en a une) ; les deux moitiés gardent son statut de contour ou de trou, sa classe et son label de type.',
        },
        erasePolyline: {
          title: 'Gomme (X)',
          description:
            'Projets de microtubules uniquement. Faites glisser sur les microtubules : la partie sous la gomme disparaît pendant le tracé, et effacer le milieu d’un microtubule le coupe en deux — sans rien sélectionner. Réglez le rayon (en pixels de l’image) avec le curseur de la barre du haut ou avec [ et ]. Le plus long morceau garde la piste, le nom et la couleur du microtubule ; les autres deviennent de nouveaux microtubules dans cette image. Tous les morceaux gardent leur label de type. Un microtubule suivi effacé entièrement n’est retiré que de cette image, sur le serveur, et cela ne peut pas être annulé. Si la source de segmentation de la vidéo est un canal ajouté comme une image unique appliquée à ses images, l’enregistrement copie aussi cette image dans les autres images que couvre ce canal ; la coupe les atteint donc aussi. Échap annule le tracé ; tout le reste d’un tracé est une étape d’annulation.',
        },
        deletePolygon: {
          title: 'Supprimer un polygone (D)',
          description:
            'Cliquez ou tracez sur les formes : tout ce que le trait touche s’estompe et est supprimé lorsque vous relâchez le bouton. Esc annule le trait. Annuler restaure les formes sans trace. Les microtubules suivis sont supprimés sur le serveur et ne peuvent pas être restaurés ; l’éditeur demande donc d’abord, une seule fois pour tous, s’il faut les retirer de cette image ou de toute la vidéo. Le mode reste actif.',
        },
      },
      keyFeatures: 'Ce que l’éditeur vous offre',
      features: {
        undoRedo:
          'Annuler et rétablir sur la géométrie et les propriétés des formes. L’historique est propre à chaque image et se réinitialise à chaque changement d’image.',
        saving:
          'L’enregistrement est explicite : le bouton Enregistrer ou Ctrl+S. En quittant par le fil d’Ariane, le bouton Kymographes ou Afficher le kymographe avec des modifications non enregistrées, l’éditeur demande s’il faut d’abord enregistrer.',
        zoomPan:
          'Zoom au pointeur, déplacement par glisser, et ajustement de l’image avec R ou 0. Les contours, les points et leur surbrillance gardent la même taille à l’écran à partir d’un zoom de 0,7× ; en deçà, les contours s’affinent pour ne pas masquer une grande image affichée en petit. À tout niveau de zoom, l’image peut être déplacée jusqu’à ce que n’importe lequel de ses bords atteigne le centre de la vue.',
        polygonManagement:
          'Une liste des formes avec sélection multiple, affichage/masquage, renommage et suppression.',
        keyboardShortcuts:
          'Pilotage complet au clavier — appuyez sur H ou ? pour la liste intégrée.',
        realTimeFeedback:
          'Des consignes par mode directement sur le canevas et un décompte en direct des formes et des sommets.',
      },
      shortcuts: 'Raccourcis clavier',
      shortcutCategories: {
        modes: 'Modes',
        actions: 'Actions',
        view: 'Affichage',
      },
      shortcutsList: {
        v: 'Mode vue',
        e: 'Édition des sommets',
        a: 'Ajout de points',
        n: 'Créer un polygone',
        p: 'Créer une polyligne',
        s: 'Découper',
        d: 'Supprimer un polygone',
        x: 'Gomme (projets de microtubules)',
        brackets: 'Rayon de la gomme plus petit / plus grand',
        tab: 'Faire défiler les modes',
        ctrlZ: 'Annuler',
        ctrlY: 'Rétablir',
        ctrlS: 'Enregistrer',
        delete: 'Supprimer la forme sélectionnée',
        enter: 'Terminer la polyligne en cours',
        escape: 'Annuler et revenir en mode Vue',
        zoom: 'Zoom avant et arrière',
        reset: 'Ajuster l’image à la vue',
        pan: 'Maintenir et faire glisser pour se déplacer dans n’importe quel mode',
        help: 'Afficher la liste des raccourcis',
      },
      workingWithPolygons: 'Travailler avec les formes',
      polygonSteps: {
        step1: 'Cliquez sur une forme pour la sélectionner',
        step2: 'Passez dans le mode correspondant à ce que vous voulez changer',
        step3: 'Effectuez la modification à la souris',
        step4:
          'Utilisez la liste de droite pour masquer, renommer, sélectionner plusieurs formes ou les supprimer',
        step5: 'Appuyez sur Ctrl+S pour enregistrer',
      },
      saveNote: 'Il n’y a pas d’enregistrement automatique continu.',
      saveNoteText:
        'Votre travail n’est enregistré que lorsque vous appuyez sur Enregistrer ou Ctrl+S, ou choisissez « Enregistrer et quitter » quand le fil d’Ariane, le bouton Kymographes ou Afficher le kymographe le demande. Passer à une autre image ou trame n’enregistre pas : les modifications non enregistrées de l’image actuelle sont perdues. Si l’image a changé sur le serveur après son ouverture (un suivi s’est terminé ou quelqu’un d’autre l’a enregistrée), l’enregistrement est refusé et un rechargement est proposé : l’écraser pourrait supprimer des microtubules suivis sur les autres images. Dans une vidéo, supprimer une forme suivie puis enregistrer la retire de toutes les images.',
      typeSpecific: 'Ce qui change selon le type de projet',
      typeSpecificList: {
        microtubules:
          'Microtubules : un panneau d’instances aux couleurs stables par piste, vos propres étiquettes de type, l’affectation à toute une piste, la propagation vers les images suivantes ou vers d’autres fichiers du projet, la suppression de piste, et un bouton Kymographes qui ouvre l’éditeur de kymographes.',
        sperm:
          'Spermatozoïdes : un panneau d’instances où vous choisissez la cellule et la partie actives avant de dessiner, ainsi que la réaffectation depuis le menu contextuel.',
        disintegration:
          'Sphéroïdes en désagrégation : le noyau dense est dessiné en vert. La fraction hors noyau et l’indice de désagrégation sont calculés au moment de l’export.',
      },
    },

    kymographs: {
      title: 'Éditeur de kymographes',
      description:
        'Chaque microtubule suivi (un trackId) a un kymographe : une ligne pour chaque image de la vidéo, échantillonnée le long du microtubule. Dans l’éditeur de kymographes, vous corrigez ce que KymoButler a détecté, dessinez ce qu’il a manqué et enregistrez le résultat ; l’export mesure ensuite ce que vous avez enregistré.',
      opening: 'L’ouvrir',
      openingList: {
        projectPage:
          'Depuis la page du projet : passez à Kymographes et cliquez sur une carte.',
        videoEditor:
          'Depuis l’éditeur vidéo (mode vidéo, projet microtubules) : le bouton Kymographes ouvre le microtubule sélectionné s’il est suivi, sinon le premier. Éditeur vidéo, dans l’éditeur de kymographes, ramène à l’image de la ligne que vous avez pointée en dernier, sinon à la première image du microtubule.',
        contextMenu:
          'Cliquez droit sur une polyligne et choisissez Afficher le kymographe.',
        untracked:
          'Une polyligne sans piste s’ouvre en lecture seule : vous voyez son kymographe et sa détection, mais ses trajectoires ne peuvent pas être enregistrées. Si elle a une piste au moment où l’éditeur s’ouvre, l’éditeur ouvre cette piste à la place.',
        precomputed:
          'Les kymographes sont calculés en arrière-plan dès qu’une vidéo est suivie ; un microtubule s’ouvre donc en général aussitôt avec son kymographe. S’il n’est pas encore prêt, l’éditeur affiche la miniature du microtubule, agrandie, avec Calcul du kymographe… jusqu’à l’arrivée du kymographe complet. Avec une Largeur de ligne de 1, la valeur par défaut, les microtubules juste avant et après celui qui est ouvert sont chargés à l’avance, si bien que précédent / suivant les affiche aussitôt.',
      },
      editing: 'Modifier les trajectoires',
      editingList: {
        tools:
          'Les outils sont sur la barre à gauche du kymographe, comme dans l’éditeur vidéo : V sélectionne, P dessine (cliquez pour ajouter des points, double-cliquez ou Entrée pour terminer, Échap pour annuler ; commencer sur une extrémité de la trajectoire sélectionnée la prolonge à partir de là), S coupe une trajectoire comme Découper dans l’éditeur vidéo (cliquez sur la trajectoire, puis sur deux points d’une ligne qui la traverse ; Échap revient d’une étape), J fusionne deux trajectoires, D supprime la trajectoire sur laquelle vous cliquez. Tab et Maj+Tab parcourent les outils quand le focus est sur la page, le kymographe ou la barre (ailleurs, Tab déplace le focus comme d’habitude), et ne font rien au milieu d’un tracé, d’une fusion ou d’une coupe ; un nouveau clic sur l’outil actif revient à Sélectionner. (Jusqu’en décembre 2026, D dessinait et M fusionnait.)',
        vertices:
          'Faites glisser un sommet de la trajectoire sélectionnée pour le déplacer et cliquez droit dessus pour le supprimer ; Maj+clic sur un segment de la trajectoire sélectionnée en insère un.',
        firstEdit:
          'La première modification d’une trajectoire détectée la réduit à des points d’ancrage (Ramer–Douglas–Peucker, tolérance de 0,5 colonne) et la marque comme modifiée (tirets longs) ; une trajectoire que vous dessinez est manuelle (tirets courts) ; les trajectoires détectées restent pleines.',
        rules:
          'Le long d’une trajectoire, chaque point est sur une image plus tardive que le précédent, les points restent sur le kymographe et une trajectoire garde au moins 2 points.',
        splitMerge:
          'Fusionner joint deux trajectoires aux points où vous cliquez, dans n’importe quel ordre : la plus précoce jusqu’à son point, puis la plus tardive à partir du sien, si bien qu’aucune image ne porte jamais deux points.',
        redetect:
          'Redétecter remplace toutes les trajectoires après confirmation, en une seule étape que vous pouvez annuler. Intensité min. dans l’éditeur ne s’applique qu’au moment de Redétecter.',
        metrics:
          'Le tableau mesure vos trajectoires avec le même code que les trajectoires détectées (lissage sur 2,5 images, une pause fait au plus 0,10 colonne par image, une course dure au moins 6 images) après avoir rempli chaque image entre vos points par interpolation linéaire. Il utilise la largeur de ligne, la réduction sur la largeur et la largeur d’intensité de l’éditeur. CSV de vitesse télécharge ces valeurs ; tant que le tableau affiche Mise à jour…, le bouton est désactivé jusqu’à ce que vos trajectoires soient mesurées à nouveau. La colonne Bord affiche ← → ↔ quand une trajectoire atteint le bord gauche ou droit du kymographe et ↑ ↓ ↕ quand elle atteint la première ou la dernière image (à 5 images près) : sa course est alors coupée par le champ de vue ou par l’enregistrement.',
        display:
          'Affichage, dans la barre latérale, fonctionne comme dans l’éditeur vidéo : Lisser l’image, un histogramme avec Auto, Min et Max, Luminosité, Contraste et Réinitialiser. Le kymographe est dessiné dans votre navigateur à partir de ses intensités brutes, dans la couleur du canal. Ce navigateur mémorise Min, Max, Luminosité et Contraste par utilisateur, vidéo et canal, séparément de ceux de l’éditeur vidéo, et Lisser l’image pour tous les kymographes ; tant que vous ne les modifiez pas, Min et Max couvrent toutes les intensités du kymographe, de la plus sombre à la plus claire, comme dans l’éditeur vidéo. Si le serveur n’envoie pas d’intensités brutes, Min et Max ne sont pas proposés et Luminosité, Contraste et Lisser l’image agissent sur l’image du serveur.',
        hide: 'L’œil de la barre et de la section Trajectoires (touche T) masque les trajectoires pour que vous voyiez le kymographe en dessous ; les bandes des images modifiées restent. Choisir un outil les affiche à nouveau ; Suppr, Annuler et Rétablir attendent tant qu’elles sont masquées, car ils modifieraient des lignes que vous ne voyez pas. Ce navigateur mémorise le choix.',
      },
      shortcutGroups: {
        tools: 'Outils',
        actions: 'Édition',
        view: 'Affichage',
        navigation: 'Navigation',
      },
      shortcutsList: {
        select: 'Sélectionner',
        draw: 'Dessiner ou prolonger une trajectoire',
        split: 'Couper',
        merge: 'Fusionner',
        deleteTrajectory: 'Supprimer la trajectoire sélectionnée',
        undo: 'Annuler',
        redo: 'Rétablir',
        save: 'Enregistrer',
        finish: 'Terminer le dessin',
        cancel: 'Annuler le dessin, la fusion ou la coupe',
        deleteTool: 'Outil Supprimer',
        cycleTools: 'Outil suivant / précédent',
        zoom: 'Zoom avant / arrière, ajuster',
        toggleTrajectories: 'Afficher ou masquer les trajectoires',
        help: 'Raccourcis clavier',
        prevNext: 'Microtubule précédent / suivant',
      },
      saving: 'Enregistrement et partage',
      savingList: {
        perChannel:
          'Les trajectoires sont enregistrées par vidéo, microtubule et canal.',
        shared:
          'Un jeu enregistré appartient au projet : le propriétaire et chaque collaborateur qui a accepté le partage voient et modifient le même jeu.',
        inFlight:
          'Un enregistrement stocke l’état que vous avez enregistré. Une modification ou une annulation faite pendant qu’il s’exécute reste non enregistrée, et un second enregistrement attend le premier.',
        conflict:
          'Si quelqu’un d’autre a enregistré le même kymographe après que vous l’avez ouvert, ou si le microtubule a changé dans la vidéo, votre enregistrement ou Accepter est refusé et un rechargement vous est proposé ; rien n’est écrasé.',
        unsaved:
          'Changer de microtubule, de canal ou de page avec des modifications non enregistrées pose d’abord la question : Enregistrer et continuer, Abandonner les modifications ou Annuler ; fermer l’onglet la pose aussi, y compris tant qu’un enregistrement n’a pas encore atteint le serveur.',
        revert:
          'Revenir à l’automatique supprime le jeu enregistré ; le kymographe revient à la détection automatique.',
      },
      reviewNote: 'Quand la segmentation change',
      reviewNoteText:
        'Chaque suivi donne à chaque microtubule un nouveau trackId, et un suivi peut se répéter plus tard ; à chaque fois, les modifications enregistrées suivent le microtubule dont les polylignes sont identiques sur au moins 90 % des images. Si sa géométrie a changé sur certaines images (les images où il était absent comptent aussi), le jeu est marqué À vérifier, les images modifiées sont mises en évidence et les colonnes sont remises à l’échelle si sa longueur a changé ; Accepter (ou enregistrer) le confirme. Sans correspondance, les modifications passent dans Modifications orphelines, où vous les rattachez à un microtubule ou les supprimez. Si leur microtubule revient plus tard (ses polylignes sont restaurées), il ne peut pas être enregistré sur ce canal tant que vous ne les y avez pas rattachées ou supprimées. Pendant que la vidéo est segmentée ou suivie, les modifications dont le microtubule a disparu pour le moment y figurent aussi : elles ne pourront être rattachées qu’une fois cela terminé, et retrouvent généralement leur microtubule d’elles-mêmes. Les modifications listées dans Modifications orphelines ne sont jamais exportées.',
      projectPage: 'Les kymographes sur la page du projet',
      projectPageText:
        'Les projets microtubules ayant au moins une vidéo suivie affichent un sélecteur Images / Kymographes. Le choix est conservé dans l’adresse et mémorisé par projet dans ce navigateur. Chaque vidéo a une section avec son nombre d’images, de microtubules, de microtubules modifiés et à vérifier, et une carte par microtubule, 30 à la fois (Afficher plus ajoute les 30 suivantes) ; le canal se choisit une fois pour tout le projet. Les microtubules d’une vidéo sont chargés quand sa section approche de l’écran, une vidéo à la fois ; d’ici là, des cartes grises réservent sa place. Les vignettes sont générées en arrière-plan la première fois qu’elles sont nécessaires et apparaissent sans rechargement ; les trajectoires enregistrées y sont dessinées.',
      export: 'Export',
      exportList: {
        allTracks:
          'L’export inclut chaque microtubule suivi, jusqu’à 300 par vidéo (vidéos non suivies : les polylignes de la première image qui en a, jusqu’à 60).',
        savedSets:
          'Un jeu enregistré (même s’il est à vérifier) est exporté tel qu’enregistré ; le seuil de vitesse de 0,01 µm/s et le plancher d’intensité ne s’appliquent qu’à la détection automatique. Les modifications orphelines ne sont pas exportées, pas plus que les modifications dont le microtubule n’est pas dans la segmentation actuelle (une vidéo en cours de nouvelle segmentation ou de nouveau suivi).',
        retrack:
          'Si une vidéo est suivie à nouveau pendant l’export, les microtubules qui ont changé d’identité en sont absents, modifications enregistrées comprises : relancez l’export.',
        measurement:
          'L’export mesure chaque trajectoire, enregistrée ou détectée, avec une largeur d’intensité de 5 et la largeur de ligne et la réduction du dialogue ; le tableau de l’éditeur utilise les réglages de l’éditeur.',
        setChannels:
          'Un canal exporté uniquement parce qu’un jeu y a été enregistré ne liste que les microtubules qui y ont un jeu.',
        columns:
          'Nouvelles colonnes : trackId, source (auto, edited, manual) et set_status (auto, saved, needs_review) ; start_frame et end_frame sont de vrais numéros d’image comptés à partir de 0.',
        frameSelection:
          'Pour les vidéos suivies, une sélection d’images décide seulement quelles vidéos sont exportées ; leurs kymographes utilisent toujours toutes les images. Les profils d’intensité respectent la sélection.',
        snr: 'Le SNR est désormais lu le long de chaque trajectoire à sa propre colonne sous-pixel, pour les trajectoires détectées comme enregistrées ; il n’est donc pas comparable aux exports antérieurs à ce changement.',
      },
    },

    // Export
    exportFeatures: {
      title: 'Export',
      description:
        'Les exports s’exécutent en arrière-plan et se téléchargent d’eux-mêmes une fois terminés. Un seul à la fois par utilisateur ; le résultat est une archive ZIP unique.',
      trackingWait:
        'Les vidéos de microtubules et de filopodes sont suivies d’une image à l’autre dès que leur dernière image est segmentée, ce qui prend des minutes pour une longue vidéo. Dès qu’une de ses images a été segmentée, un export qui couvre la vidéo attend la fin de son suivi, et sa ligne de progression l’indique ; au bout de deux heures, il s’arrête et vous invite à exporter à nouveau. La page du projet affiche ces vidéos tant qu’elles attendent. Une vidéo dont le suivi a échoué est exportée sans trackId (et, pour les microtubules, sans vitesses de croissance), et l’export l’indique.',
      packageContents: 'Ce que contient l’archive',
      contents: {
        originalImages: {
          title: 'Images d’origine',
          description: 'Les fichiers que vous avez importés, inchangés.',
        },
        visualizations: {
          title: 'Visualisations',
          description:
            'Superpositions rendues avec des formes numérotées, dans les couleurs, épaisseurs de trait et transparences de votre choix.',
        },
        annotations: {
          title: 'Annotations',
          description:
            'Géométrie exploitable par une machine dans les formats cochés — et, pour les projets microtubules, des fichiers ImageJ et CVAT toujours inclus.',
        },
        metrics: {
          title: 'Mesures',
          description:
            'Un classeur dont les feuilles dépendent du type de projet, en XLSX, CSV ou JSON.',
        },
      },
      annotationFormats: 'Formats d’annotation',
      formats: {
        coco: 'COCO : le format standard des cadres de détection. Les polygones à trous sont exportés sous forme de masques par longueurs de plage.',
        yolo: 'YOLO : des boîtes englobantes, le polygone figurant dans une ligne de commentaire. Les polylignes ouvertes ne peuvent pas être représentées et sont ignorées.',
        json: 'JSON maison : coordonnées et métadonnées complètes, avec regroupement par cellule pour les projets spermatozoïdes.',
        imagej:
          'RoiSet ImageJ : une archive qui s’ouvre directement dans le gestionnaire de ROI de Fiji, un ROI par filament et par coupe, coloré selon la classe ou la piste. Projets microtubules uniquement, toujours inclus.',
        cvat: 'CVAT 1.1 : des polylignes portant leur identité de piste en attribut. Projets microtubules uniquement, toujours inclus.',
      },
      calculatedMetrics: 'Mesures par type de projet',
      metricsDescription: 'Le classeur obtenu dépend de ce que vous mesurez :',
      metricsTable: {
        projectType: 'Type de projet',
        sheet: 'Feuille et contenu',
        spheroid:
          'Polygon Metrics + Summary — aire, périmètre, circularité, diamètres de Feret, solidité et davantage, une ligne par forme',
        spheroidInvasive:
          'Image Metrics — une ligne par image, avec la fraction hors noyau, l’indice de désagrégation, les aires du noyau et d’invasion, et le panneau de dispersion',
        wound:
          'Polygon Metrics + Summary + WoundTimeSeries — la courbe de fermeture, graphique intégré',
        sperm:
          'Sperm Metrics — longueurs de la tête, de la pièce intermédiaire, du flagelle et totale, une ligne par cellule. Chaque image est convertie avec sa propre taille de pixel (colonne Pixel Size) : celle d’un JPEG ou TIFF Olympus cellSens est lue au téléversement, et la valeur saisie à l’export couvre les images qui n’en ont pas',
        microtubules:
          'Microtubule Metrics + Channel Totals + Track Growth — longueur, intensité par canal et, pour les vidéos, la variation depuis l’observation précédente du même microtubule (px/image et µm/min), une ligne par image, filament et canal ; Track Growth donne à chaque microtubule suivi sa vitesse de croissance, une droite ajustée à sa longueur au cours du temps (µm/min, avec R² et une estimation robuste)',
        microcapsule:
          'Microcapsule Metrics + Summary — une ligne par capsule complète ; celles coupées par le bord sont exclues',
        neurite:
          'neurite_metrics — Neurites (une ligne par neurite primaire) et Somas (une ligne par corps cellulaire, avec le stade de développement), qui nécessitent une taille de pixel ; Intensity (intensité des somas et des neurites sur chaque canal en valeurs brutes de la caméra, une ligne par image, canal et classe — sans taille de pixel ; un simple PNG ou JPG compte pour un seul canal nommé image) ; et une feuille README',
      },
      scaleTitle: 'Taille du pixel et unités',
      scaleText:
        'Saisissez une taille de pixel en micromètres et toutes les longueurs et aires seront converties. Le champ se remplit automatiquement à partir de la calibration du fichier lorsqu’elle existe. Sans valeur exploitable, l’export revient aux pixels : vérifiez donc les unités dans les en-têtes de colonnes.',
      howToExport: 'Comment exporter',
      exportSteps: {
        step1: 'Ouvrez le projet et cliquez sur Exporter',
        step2: 'Choisissez les images à inclure, ou toutes',
        step3:
          'Renseignez la taille du pixel si vous voulez des micromètres, et choisissez les couleurs des visualisations',
        step4: 'Cochez les formats d’annotation et de mesures nécessaires',
        step5:
          'Lancez l’export et laissez-le se dérouler : la progression s’affiche en direct',
        step6: 'L’archive se télécharge d’elle-même une fois terminée',
      },
      exportNote: 'L’échec d’une étape ne fait pas échouer l’export.',
      exportNoteText:
        'Les étapes facultatives se soldent par un avertissement et le reste de l’archive est tout de même produit. Pour l’intensité des microtubules, une exécution dégradée est en outre consignée dans l’archive elle-même, dans metrics_status.json et en tête du guide des mesures : consultez-les avant de vous fier à une feuille.',
      flatFieldNote: 'Intensités corrigées de l’éclairage inégal',
      flatFieldNoteText:
        'Si l’éclairage inégal d’une vidéo a été corrigé au téléversement, toutes les intensités de Microtubule Metrics et des feuilles des kymographes, fonds compris, sont mesurées dans les images corrigées, celles que montre l’éditeur. La colonne flatFieldProfile (flat_field_profile dans les feuilles des kymographes) nomme le profil utilisé et reste vide là où rien n’a été corrigé. Ne divisez pas à nouveau par l’éclairage. La colonne relativeIllumination de Microtubule Metrics indique la lumière reçue par chaque microtubule (1 = la moyenne de l’image). Au bord sombre du champ, les intensités restent trop faibles même après correction : écartez les lignes inférieures à 0,85 avant de les comparer. Cette limite provient de cinq séances sur un seul microscope : vérifiez que votre conclusion ne dépend pas de sa valeur exacte.',
    },

    // Essais automatisés
    automatedEssays: {
      title: 'Essais automatisés',
      description:
        'Un essai microtubules par lots, situé hors du système de projets. Importez un dossier d’enregistrements de puits au format Nikon ND2 et recevez une ligne par filament : sa longueur, l’intensité le long de celui-ci et son fond local.',
      howTo: 'Lancer un lot',
      steps: {
        step1:
          'Ouvrez Essais automatisés depuis le menu sous votre photo de profil',
        step2:
          'Glissez le dossier de fichiers .nd2 sur la page, ou utilisez le bouton de sélection de dossier',
        channels:
          'Si le dossier soulève des questions sur ses canaux, une boîte de dialogue les pose juste après l’import ; rien ne s’exécute tant que vous n’avez pas répondu. Un dossier sans question démarre aussitôt. Si le serveur ne peut pas encore lire les canaux, la carte de la tâche l’indique, et le traitement démarre tout seul, ou la carte propose ses questions, dès qu’il le peut',
        step3:
          'Patientez : les tâches s’exécutent une par une et la liste se rafraîchit d’elle-même tant qu’une tâche est en cours',
        step4:
          'Téléchargez l’archive, ou utilisez « Relancer » pour retraiter les mêmes fichiers sans les réimporter. « Relancer » relit d’abord le dossier avec les réponses que la tâche a déjà ; s’il n’y a plus rien à demander, le traitement démarre aussitôt, sinon les questions sont posées sur la carte de la tâche, avec la raison si les réponses précédentes ne conviennent plus',
      },
      results: 'Ce que vous recevez',
      resultsList: {
        csv: 'results.csv — une ligne par microtubule du canal principal, avec sa longueur, l’intensité le long de celui-ci et son fond. Si le canal de fluorescence est une courte série temporelle, chaque microtubule a une ligne par image (colonne tirf_frame). Les colonnes 34 à 36 indiquent le canal sur lequel les intensités ont été lues, son canal de solution et le fichier de celui-ci',
        failures:
          'failures.csv — chaque puits ou position qui n’a pas pu être produit, et pourquoi. Il est toujours écrit, même vide',
        focus:
          'focus_qc.csv — une ligne par position, avec un score de flou pour le canal segmenté et pour le canal mesuré. results.csv porte le même verdict pour chaque filament',
        overlays:
          'Images superposées par position : l’une vérifie la segmentation par rapport à son propre signal d’entrée et, pour chaque canal mesuré, une autre vérifie la bande mesurée par rapport au signal',
        annotations:
          'Un fichier JSON par position, avec les lignes médianes tracées et leurs longueurs',
        perChannel:
          'results_<KEY>.csv — une table de plus pour chaque canal mesuré supplémentaire, par exemple results_TIRF_640.csv pour TIRF 640, avec les mêmes lignes dans le même ordre que results.csv. Chaque canal est lu le long des mêmes filaments tracés et prend le canal de solution de sa propre longueur d’onde ; ses scores de flou sont dans focus_qc_<KEY>.csv',
        wells:
          'wells.csv — une ligne par enregistrement de chaque puits : ses fichiers, positions et images, un canal qui lui manque et, s’il n’a pas été mesuré, pourquoi',
        runSettings:
          'run_settings.json — ce qui a décidé l’exécution : le rôle de chaque canal et qui l’a fixé, quelle table contient quel canal, et chaque avis affiché sur la carte',
      },
      focusNote: 'L’indicateur de flou est consultatif — rien n’est écarté.',
      focusNoteText:
        'Il mesure quelle part de l’image est occupée par de la structure se détachant nettement du bruit : un champ densément couvert peut donc passer même flou. Il penche du côté de la conservation des données, jamais de leur rejet. Ses seuils ont été ajustés sur une seule acquisition ; une autre exposition ou une autre caméra est donc signalée out_of_calibration dans la colonne reason — c’est une remarque sur le seuil, pas sur votre image.',
      channelNote: 'L’IRM est segmentée, la fluorescence est mesurée.',
      channelNoteText:
        'Le modèle a été entraîné sur de l’IRM : les filaments y sont tracés et chaque canal de fluorescence est lu le long de ces tracés. Le rôle d’un canal se déduit de son nom, vérifié par rapport à la configuration optique et au trajet lumineux du microscope ; l’ordre des canaux et des fichiers ne décide de rien. Quand cela ne règle pas tout, la page pose ses questions juste après l’import, avant toute exécution : le rôle d’un canal (un nom comme New, ou TIRF 488 enregistré sur le trajet lumineux IRM), le canal qui va dans results.csv, le canal de solution qui correspond à un canal mesuré, l’enregistrement qui compte pour un puits enregistré deux fois, et si un puits auquel il manque un canal est mesuré. Quand une exécution a son propre choix par défaut (la plus courte longueur d’onde pour results.csv, aucun canal de solution), il est présélectionné et signalé comme suggestion. Les réponses sont conservées avec la tâche et chaque relance les réutilise tant que le dossier les accepte ; « Répondre plus tard » laisse la tâche en attente. Un puits sans canal IRM ou sans le canal principal ne peut qu’être écarté, car rien n’y serait mesurable : la page ne propose que cela, et la carte de l’exécution nomme chaque puits qu’une réponse a écarté. Une exécution sans questions, par exemple celle dont les options d’import nommaient les canaux, signale un tel puits comme non mesuré, plutôt que de le segmenter à partir d’autre chose. Un puits peut être un fichier contenant tous les canaux, ou un fichier par canal — ceux-ci sont appariés d’après le nom du puits dans les noms de fichier.',
      mainChannelNote:
        'Avec plusieurs canaux de fluorescence, vous choisissez celui de results.csv.',
      mainChannelNoteText:
        'Chaque canal de fluorescence est mesuré, chacun dans sa propre table. results.csv, la table que lisent les scripts existants, contient le canal que vous choisissez après l’import ; la plus courte longueur d’onde (TIRF 488 avant TIRF 640) est présélectionnée, et la carte de l’exécution indique lequel. Un canal mesuré ne reçoit un canal de solution d’une autre longueur d’onde que par votre réponse : si le dossier a des canaux de solution mais aucun de sa longueur d’onde, la page demande lequel lui revient, « aucun » étant suggéré. Sans aucun, sa colonne de solution reste vide, et la carte le signale.',
      retentionNote: 'Les fichiers importés sont nettoyés, pas les résultats.',
      retentionNoteText:
        'Les fichiers d’entrée sont conservés 30 jours après chaque exécution, si bien que toute exécution peut être refaite sans nouvel import. Une exécution les conserve jusqu’à ce que vous la supprimiez si elle a laissé un canal enregistré sans mesure, s’est arrêtée sur un canal sans rôle ou n’a pas mesuré un puits, quelle qu’en soit la raison. Le résultat, lui, reste jusqu’à ce que vous supprimiez la tâche. Une tâche qui attend des réponses sur ses canaux conserve ses fichiers les mêmes 30 jours, comptés depuis l’import ou la dernière réponse ; restée sans réponse, elle expire et le dossier doit être importé de nouveau.',
      flatFieldNote: 'L’éclairage inégal est corrigé par défaut.',
      flatFieldNoteText:
        'Un champ TIRF est plus sombre sur ses bords : l’exécution mesure donc l’éclairage à partir de son propre canal de solution et divise signal_minus_background et net_mean_intensity par celui-ci ; la colonne flat_field_profile nomme le profil, et toutes les autres colonnes restent brutes. Un canal sans canal de solution utilisable reste non corrigé, et la carte de l’exécution le signale. Désactivez Corriger l’éclairage inégal sur la page de téléversement pour obtenir de simples différences ; Relancer conserve ce choix.',
    },

    // Segmenter
    segmenter: {
      title: 'Segmenter',
      description:
        'Un outil d’annotation de polygones autonome, avec ses propres jeux de données et sa palette de classes, distinct des projets et de l’éditeur de segmentation.',
      features: {
        datasets:
          'Créez des jeux de données et importez-y des images fixes ; ils vous sont propres.',
        classes:
          'Définissez vos classes avec noms et couleurs. Supprimer une classe conserve ses polygones et se contente de leur retirer l’affectation.',
        polygons:
          'Dessinez, modifiez et supprimez des polygones fermés et attribuez une classe à chacun. Les polygones qui se chevauchent sont pleinement pris en charge.',
        saving:
          'L’enregistrement est explicite — bouton Enregistrer ou Ctrl+S — et il est bloqué si l’annotation existante n’a pas pu être chargée, afin qu’un canevas vide n’écrase jamais un travail réel.',
      },
      scopeNote: 'Pour l’instant, annotation manuelle uniquement.',
      scopeNoteText:
        'Segmenter n’embarque encore aucun apprentissage automatique : ni pré-annotation, ni apprentissage actif, ni export. Il est accessible à l’adresse /segmenter.',
    },

    // Partage
    sharedProjects: {
      title: 'Partage et collaboration',
      description:
        'Partagez un projet avec vos collègues par e-mail ou par lien. Une fois l’invitation acceptée, il apparaît dans leur propre tableau de bord.',
      sharingFeatures: 'Ce que le partage permet',
      features: {
        collaborative:
          'Accès collaboratif : un collaborateur peut consulter, modifier les annotations, lancer la segmentation, exporter et marquer le projet comme vérifié — mais pas le renommer, ni changer son type ou son modèle de segmentation, qui restent au propriétaire',
        emailInvite:
          'Invitations par e-mail : le partage fonctionne que le message arrive ou non, la remise pouvant prendre plusieurs minutes',
        linkShare:
          'Partage par lien : le lien se rattache à la personne qui l’accepte, avec une expiration facultative',
        revokeAccess: 'Révocable à tout moment, avec effet immédiat',
        multipleCollaborators:
          'Autant de collaborateurs que nécessaire, chacun classant le projet dans ses propres dossiers',
      },
      howToShare: 'Comment partager',
      shareSteps: {
        step1: 'Ouvrez le projet que vous souhaitez partager',
        step2: 'Cliquez sur Partager dans la barre d’outils du projet',
        step3:
          'Saisissez l’adresse e-mail de votre collaborateur, ou créez un lien',
        step4: 'Envoyez l’invitation',
        step5:
          'Gérez ou révoquez les partages depuis la même boîte de dialogue, où chacun affiche son état',
      },
      permissionsNote:
        'Le partage sert à collaborer, pas seulement à consulter.',
      permissionsNoteText:
        'Les collaborateurs peuvent modifier les annotations et, sur une vidéo, leurs modifications ont les mêmes conséquences d’une image à l’autre que les vôtres. Seul le propriétaire peut renommer un projet, changer son type, le repartager ou le supprimer.',
    },

    // Public API
    publicApi: {
      title: 'API publique',
      intro:
        "Tout ce que les modèles font dans l'application est aussi accessible aux scripts et aux autres programmes via une API HTTP versionnée. Vous envoyez une image et recevez la segmentation dans le format de votre choix. Rien n'est conservé : aucun projet n'est créé et l'image est supprimée dès que la réponse est envoyée.",
      keyHeading: 'Obtenir une clé',
      keyStep1: 'Ouvrez Paramètres → API.',
      keyStep2:
        "Nommez la clé, donnez-lui éventuellement une date d'expiration, puis créez-la.",
      keyStep3:
        'Copiez-la immédiatement. Seule une empreinte de la clé est enregistrée, elle ne pourra donc plus être affichée.',
      keyNoteLabel: 'Pas de clé dans une URL',
      keyNoteText:
        "Envoyez la clé uniquement dans l'en-tête Authorization. Une clé placée dans une URL est refusée, et vous devriez la révoquer, car les URL finissent dans les journaux.",
      requestHeading: 'Votre première requête',
      requestText: 'Listez les modèles, puis segmentez une image :',
      formatsHeading: 'Formats de sortie',
      formatsText: 'Choisissez-en un avec le champ output_format :',
      formatCol: 'Format',
      formatWhatCol: 'Ce que vous recevez',
      formatJson:
        "Les objets en JSON : polygones avec leurs trous, ou polylignes, en pixels de l'image. Format par défaut.",
      formatCoco: "Annotations d'instances COCO.",
      formatMask:
        "Une image d'étiquettes 16 bits : chaque objet a sa propre valeur de pixel et 0 est le fond.",
      formatImagej: 'Un RoiSet.zip pour ImageJ / Fiji.',
      formatYolo:
        'Étiquettes de segmentation YOLO dans un zip. Modèles à polygones uniquement.',
      modelsHeading: 'Modèles et paramètres',
      modelsText:
        "Les treize modèles sont disponibles. Tous les modèles ne lisent pas tous les paramètres : threshold et detect_holes s'appliquent à certains et sont refusés pour les autres ; interrogez donc GET /api/v1/models pour savoir ce que chacun accepte et renvoie.",
      depthNoteLabel: 'Images 16 bits',
      depthNoteText:
        "Le modèle microtubules et les deux modèles neurites/somas utilisent l'image 16 bits à pleine profondeur. Pour tous les autres modèles, une image 16 bits est d'abord ramenée à 8 bits, et la réponse le signale par un avertissement.",
      jobsHeading: 'Images plus grandes et lots',
      jobsText:
        "Une requête vers /segment garde la connexion ouverte jusqu'à la fin du modèle. Pour une image de plus de 4096 × 4096 pixels, ou pour de nombreuses images, créez un job avec POST /api/v1/jobs : l'envoi répond immédiatement, vous interrogez le job et vous récupérez le résultat de chaque image lorsqu'il est prêt, en choisissant alors le format de sortie. Un job accepte jusqu'à 20 images de 8192 × 8192 pixels au plus (4096 × 4096 pour le modèle spheroid_disintegration), et ses résultats sont conservés 24 heures.",
      limitsHeading: 'Limites',
      limit1: "Images jusqu'à 4096 × 4096 pixels et 64 Mio.",
      limit2: '120 requêtes par minute et 2 segmentations en cours par clé.',
      limit3:
        "Une image par requête. Les vidéos, les fichiers ND2 et le suivi ne sont disponibles que dans l'application.",
      referenceHeading: 'Référence complète',
      referenceText:
        'Chaque champ, erreur et exemple figure dans la référence interactive ; le document OpenAPI décrit le même contrat pour les générateurs de code.',
      referenceDocs: 'Référence interactive',
      referenceOpenApi: 'Document OpenAPI',
    },

    // Dépannage
    troubleshooting: {
      title: 'Dépannage',
      description:
        'Les problèmes réellement rencontrés, et ce qui les provoque.',
      table: {
        symptom: 'Symptôme',
        cause: 'Cause et solution',
      },
      items: {
        uploadRejected: {
          symptom: 'Un fichier est refusé avant même le début de l’import',
          cause:
            'Les images isolées sont plafonnées à 20 Mo. Un TIFF plus gros est traité comme une pile et relève alors de la limite de 100 Go, sauf un TIFF couleur d’une seule page, qui reste une image (jusqu’à 512 Mo). Les noms de canaux de plus de 64 caractères sont refusés d’emblée : réexportez avec des libellés plus courts.',
        },
        darkFrames: {
          symptom: 'Les images paraissent presque noires',
          cause:
            'Les données à grande profondeur de bits ont besoin d’un fenêtrage. Utilisez les curseurs Min et Max de ce canal ; chaque canal a le sien.',
        },
        noDetections: {
          symptom: 'Le modèle ne trouve presque rien',
          cause:
            'Vérifiez d’abord le contraste et le type de projet — le seuil n’est réglable nulle part, chaque modèle applique la valeur avec laquelle il a été validé. Si le type de projet permet un choix de modèle, un modèle plus précis peut aider ; si les détections ne suivent rien dans l’image, c’est le mauvais canal qui est segmenté.',
        },
        wrongChannel: {
          symptom:
            'Beaucoup de formes, mais elles ne suivent rien dans l’image',
          cause:
            'Ce n’est pas le bon canal qui est segmenté. Définissez explicitement la source de segmentation dans la liste des canaux ; le modèle des microtubules ne fonctionne qu’en IRM.',
        },
        colorsChange: {
          symptom: 'Les couleurs des objets changent d’une image à l’autre',
          cause:
            'Le suivi entre images n’est pas allé au bout pour ce conteneur. Les couleurs suivent l’identité de piste : une image non suivie en reçoit de nouvelles.',
        },
        exportSlow: {
          symptom: 'Un export reste bloqué à 95 %',
          cause:
            'C’est l’étape de compression. Sur un grand projet, surtout avec des kymographes, elle prend réellement du temps.',
        },
        lostEdits: {
          symptom: 'Des modifications ont disparu',
          cause:
            'Passer à une autre image n’enregistre pas, et une nouvelle segmentation remplace celle de l’image. Appuyez sur Ctrl+S avant de passer à la suite. Si un enregistrement a été refusé parce que l’image a changé sur le serveur, rechargez-la et refaites la modification.',
        },
      },
      helpNote: 'Toujours bloqué ?',
      helpNoteText:
        'Utilisez le bouton de retour pour envoyer un rapport de bogue ou une suggestion : il parvient directement aux mainteneurs.',
    },

    // Navigation de pied de page
    footer: {
      backToHome: 'Retour à l’accueil',
      backToTop: 'Retour en haut',
    },
  },
  legal: {
    terms: {
      title: "Conditions d'Utilisation",
      lastUpdated: 'Dernière mise à jour : janvier 2025',
      disclaimer:
        'En utilisant SpheroSeg, vous acceptez ces conditions. Veuillez les lire attentivement.',
      sections: {
        acceptance: {
          title: '1. Acceptation des Conditions',
          content:
            'En accédant ou en utilisant SpheroSeg ("le Service"), vous acceptez d\'être lié par ces Conditions d\'Utilisation ("Conditions") et toutes les lois et règlements applicables. Si vous n\'acceptez pas ces conditions, il vous est interdit d\'utiliser ce service. Ces Conditions constituent un accord juridiquement contraignant entre vous et SpheroSeg.',
        },
        useLicense: {
          title: "2. Licence d'Utilisation et Usage Autorisé",
          content: "L'autorisation d'utiliser SpheroSeg est accordée pour :",
          permittedUses: [
            'Fins de recherche personnelle et non commerciale',
            'Recherche académique et éducative',
            'Publications et études scientifiques',
            'Recherche et analyse biomédicale',
          ],
          licenseNote:
            "Il s'agit de l'octroi d'une licence, non d'un transfert de propriété. Vous ne pouvez pas utiliser le service à des fins commerciales sans consentement écrit explicite.",
        },
        dataUsage: {
          title: '3. Utilisation des Données et Apprentissage Automatique',
          importantTitle: 'Important : Utilisation de Vos Données',
          importantContent:
            "En téléchargeant des images et des données vers SpheroSeg, vous consentez à ce que nous utilisions ces données pour améliorer et entraîner nos modèles d'apprentissage automatique pour une meilleure précision de segmentation.",
          ownershipTitle: 'Propriété des données :',
          ownershipContent:
            "Vous conservez la propriété de toutes les données que vous téléchargez vers SpheroSeg. Cependant, en utilisant notre service, vous nous accordez l'autorisation de :",
          permissions: [
            "Traiter vos images pour l'analyse de segmentation",
            'Utiliser les données téléchargées (sous forme anonymisée) pour améliorer nos algorithmes ML',
            "Améliorer la précision du modèle grâce à l'apprentissage continu",
            'Développer de nouvelles fonctionnalités et capacités de segmentation',
          ],
          protectionNote:
            "Toutes les données utilisées pour l'entraînement ML sont anonymisées et dépouillées d'informations d'identification. Nous ne partageons pas vos données brutes avec des tiers sans consentement explicite.",
        },
        userResponsibilities: {
          title: "4. Responsabilités de l'Utilisateur",
          content: 'Vous acceptez de :',
          responsibilities: [
            'Utiliser le service uniquement à des fins légales',
            'Respecter les droits de propriété intellectuelle',
            "Ne pas tenter de faire de l'ingénierie inverse ou de compromettre le service",
            "Fournir des informations exactes lors de la création d'un compte",
            'Maintenir la sécurité de vos identifiants de compte',
          ],
        },
        serviceAvailability: {
          title: '5. Disponibilité du Service et Limitations',
          content:
            "Bien que nous nous efforcions de maintenir la disponibilité continue du service, SpheroSeg est fourni \"tel quel\" sans garanties d'aucune sorte. Nous ne garantissons pas un accès ininterrompu, et le service peut faire l'objet de maintenance, de mises à jour ou d'indisponibilité temporaire.",
        },
        limitationLiability: {
          title: '6. Limitation de Responsabilité',
          content:
            "En aucun cas SpheroSeg, ses développeurs ou affiliés ne seront responsables de dommages indirects, accessoires, spéciaux, consécutifs ou punitifs, y compris mais sans s'y limiter à la perte de données, de profits ou d'opportunités commerciales, découlant de votre utilisation du service.",
        },
        privacy: {
          title: '7. Confidentialité et Protection des Données',
          content:
            'Votre vie privée est importante pour nous. Veuillez consulter notre Politique de Confidentialité, qui régit la façon dont nous collectons, utilisons et protégeons vos informations personnelles et données de recherche.',
        },
        changes: {
          title: '8. Modifications des Conditions',
          content:
            "Nous nous réservons le droit de modifier ces Conditions à tout moment. Les modifications prendront effet immédiatement après publication. Votre utilisation continue du service constitue l'acceptation des Conditions modifiées.",
        },
        termination: {
          title: '9. Résiliation',
          content:
            "Chaque partie peut résilier cet accord à tout moment. Après résiliation, votre droit d'accéder au service cessera immédiatement, bien que ces Conditions restent en vigueur concernant l'utilisation antérieure.",
        },
        governingLaw: {
          title: '10. Loi Applicable',
          content:
            'Ces Conditions sont régies et interprétées conformément aux lois applicables. Tout litige sera résolu par arbitrage contraignant ou devant les tribunaux de juridiction compétente.',
        },
      },
      contact: {
        title: 'Informations de Contact :',
        content:
          'Si vous avez des questions concernant ces Conditions, veuillez nous contacter à prusek@utia.cas.cz',
      },
      navigation: {
        backToHome: "Retour à l'Accueil",
        privacyPolicy: 'Politique de Confidentialité',
      },
    },
    privacy: {
      title: 'Politique de Confidentialité',
      lastUpdated: 'Dernière mise à jour : janvier 2025',
      disclaimer:
        'Votre vie privée est importante pour nous. Cette politique explique comment nous collectons, utilisons et protégeons vos données.',
      sections: {
        introduction: {
          title: '1. Introduction',
          content:
            'Cette Politique de Confidentialité explique comment SpheroSeg ("nous", "notre") collecte, utilise, protège et partage vos informations lorsque vous utilisez notre plateforme pour la segmentation et l’analyse d’images de microscopie. En utilisant notre service, vous consentez aux pratiques de données décrites dans cette politique.',
        },
        informationCollected: {
          title: '2. Informations que Nous Collectons',
          content:
            'Nous collectons les informations que vous nous fournissez directement lorsque vous créez un compte, téléchargez des images, créez des projets et interagissez avec nos services.',
          personalInfo: {
            title: '2.1 Informations Personnelles',
            items: [
              'Nom et adresse e-mail',
              'Affiliation institutionnelle ou organisationnelle',
              'Identifiants de compte et préférences',
              'Informations de contact pour les demandes de support',
            ],
          },
          researchData: {
            title: '2.2 Données de Recherche et Images',
            ownershipTitle: 'Vos Données de Recherche',
            ownershipContent:
              'Vous conservez la propriété complète de toutes les images et données de recherche que vous téléchargez vers SpheroSeg. Nous ne revendiquons jamais la propriété de votre contenu.',
            items: [
              'Images que vous téléchargez pour analyse',
              'Métadonnées de projets et paramètres',
              'Résultats de segmentation et annotations',
              "Paramètres d'analyse et configurations personnalisées",
            ],
          },
          usageInfo: {
            title: "2.3 Informations d'Utilisation",
            items: [
              "Données de journal et horodatages d'accès",
              "Informations sur l'appareil et type de navigateur",
              "Modèles d'utilisation et interactions avec les fonctionnalités",
              "Métriques de performance et rapports d'erreur",
            ],
          },
        },
        mlTraining: {
          title: '3. Apprentissage Automatique et Amélioration des Données',
          importantTitle:
            "Important : Utilisation de Vos Données pour l'Entraînement IA",
          importantIntro:
            "Pour améliorer continuellement nos algorithmes de segmentation, nous pouvons utiliser les images téléchargées et les données pour entraîner et améliorer nos modèles d'apprentissage automatique.",
          controlTitle: 'Vous avez un contrôle total sur vos données :',
          controlContent:
            "Lors de la création de compte, vous pouvez choisir d'autoriser l'utilisation de vos données pour l'entraînement ML. Vous pouvez modifier ces préférences à tout moment.",
          manageTitle: 'Pour gérer votre consentement :',
          manageContent:
            "Allez dans Paramètres → onglet Confidentialité dans votre tableau de bord. Là, vous pouvez activer ou désactiver le consentement d'entraînement ML et choisir des objectifs spécifiques (amélioration d'algorithme, développement de fonctionnalités) pour lesquels vos données peuvent être utilisées.",
          howWeUse: {
            title: 'Comment Nous Utilisons Vos Données pour ML :',
            items: [
              'Entraînement de Modèle : Les images sont utilisées pour entraîner les algorithmes de segmentation pour une meilleure précision',
              "Amélioration d'Algorithmes : Vos corrections de segmentation aident à améliorer la détection automatique",
              "Développement de Fonctionnalités : Les modèles d'utilisation guident le développement de nouveaux outils d'analyse",
              'Assurance Qualité : Les données aident à valider et tester de nouvelles versions de modèles',
            ],
          },
          protection: {
            title: "Protection des Données dans l'Entraînement ML :",
            items: [
              "Anonymisation : Toutes les données sont anonymisées avant utilisation dans l'entraînement ML",
              "Suppression de Métadonnées : Les informations d'identification personnelles et institutionnelles sont supprimées",
              "Traitement Sécurisé : L'entraînement se déroule dans des environnements sécurisés et isolés",
              'Aucune Distribution de Données Brutes : Vos images originales ne sont jamais partagées avec des tiers',
            ],
          },
        },
        howWeUse: {
          title: '4. Comment Nous Utilisons Vos Informations',
          content: 'Nous utilisons les informations collectées pour :',
          purposes: [
            'Fournir et maintenir les services de segmentation',
            "Traiter vos images et générer des résultats d'analyse",
            'Améliorer nos algorithmes et développer de nouvelles fonctionnalités',
            'Communiquer avec vous concernant votre compte et les mises à jour',
            'Fournir un support technique et un dépannage',
            'Se conformer aux obligations légales et protéger nos droits',
          ],
        },
        dataSecurity: {
          title: '5. Sécurité et Protection des Données',
          content:
            'Nous mettons en œuvre des mesures de sécurité robustes incluant :',
          measures: [
            'Chiffrement des données en transit et au repos',
            'Audits de sécurité réguliers et évaluations de vulnérabilité',
            "Contrôles d'accès et systèmes d'authentification",
            'Procédures de sauvegarde sécurisée et de récupération après sinistre',
            "Formation à la sécurité des employés et limitations d'accès",
          ],
        },
        dataSharing: {
          title: '6. Partage de Données et Tiers',
          noSaleStatement:
            'Nous ne vendons pas vos informations personnelles ou données de recherche.',
          sharingContent:
            'Nous ne pouvons partager des informations que dans ces circonstances limitées :',
          circumstances: [
            'Avec votre consentement explicite',
            'Pour se conformer aux obligations légales ou ordonnances judiciaires',
            'Avec des fournisseurs de services de confiance qui aident à faire fonctionner notre plateforme (sous des accords de confidentialité stricts)',
            'Pour protéger nos droits, sécurité ou propriété',
            'Sous forme anonymisée et agrégée pour les publications de recherche (avec votre consentement)',
          ],
        },
        privacyRights: {
          title: '7. Vos Droits de Confidentialité et Choix',
          content: 'Vous avez le droit de :',
          rights: [
            'Accès : Demander des copies de vos données personnelles et contenu de recherche',
            'Rectification : Mettre à jour ou corriger des informations inexactes',
            'Suppression : Demander la suppression de votre compte et données associées',
            'Portabilité : Exporter vos données dans un format lisible par machine',
            "Exclusion : Demander l'exclusion de l'entraînement ML. Note : Cela peut limiter les fonctionnalités suivantes : précision de segmentation automatique, recommandations de modèle personnalisées, suggestions de seuil adaptatif, optimisations de traitement par lots et futures améliorations alimentées par IA. Contactez le support pour les impacts spécifiques sur votre compte.",
            'Restriction : Limiter comment nous traitons vos informations',
          ],
          contactNote:
            'Pour exercer ces droits, contactez-nous à prusek@utia.cas.cz. Nous répondrons dans les 30 jours.',
        },
        dataRetention: {
          title: '8. Conservation des Données',
          content:
            "Nous distinguons entre les données personnelles et les données d'entraînement ML :",
          categories: [
            'Données Personnelles/de Compte : Tous les identifiants personnels, informations de profil, paramètres de compte et historique de transaction seront définitivement supprimés dans les 90 jours de la fermeture du compte.',
            'Données de Recherche : Les images originales et données de projet liées à votre compte seront supprimées dans les 90 jours de la fermeture du compte.',
            "Données d'Entraînement ML : Les données utilisées pour l'entraînement ML sont d'abord anonymisées/pseudonymisées pour supprimer tous les identifiants personnels. Ces données anonymisées peuvent être conservées indéfiniment pour préserver les améliorations du modèle, sauf si vous vous excluez spécifiquement de l'entraînement ML ou demandez une suppression complète.",
            "Options d'Exclusion : Vous pouvez demander la suppression complète de toutes les données, y compris les données anonymisées d'entraînement ML, en contactant prusek@utia.cas.cz. Le temps de traitement est typiquement de 30 jours.",
          ],
        },
        internationalTransfers: {
          title: '9. Transferts Internationaux de Données',
          content:
            "Vos données peuvent être traitées dans des pays autres que le vôtre. Nous assurons des protections et garanties appropriées pour les transferts internationaux, y compris des clauses contractuelles standard et des décisions d'adéquation.",
        },
        childrensPrivacy: {
          title: '10. Confidentialité des Enfants',
          content:
            "Notre service est destiné aux chercheurs et ne s'adresse pas aux enfants de moins de 16 ans. Nous ne collectons pas sciemment d'informations personnelles auprès d'enfants de moins de 16 ans. Si nous découvrons une telle collecte, nous supprimerons promptement les informations.",
        },
        policyChanges: {
          title: '11. Modifications de Cette Politique',
          content:
            "Nous pouvons mettre à jour cette Politique de Confidentialité pour refléter les changements dans nos pratiques ou exigences légales. Nous vous informerons des changements importants par e-mail ou avis proéminent sur notre site web. L'utilisation continue constitue l'acceptation des conditions mises à jour.",
        },
        contact: {
          title: '12. Informations de Contact',
          dpo: 'Délégué à la Protection des Données : prusek@utia.cas.cz',
          general: 'Demandes Générales : prusek@utia.cas.cz',
          postal: 'Adresse Postale :',
          address: {
            line1: 'ÚTIA AV ČR',
            line2: 'Pod Vodárenskou věží 4',
            line3: '182 08 Prague 8',
            line4: 'République Tchèque',
          },
        },
      },
      navigation: {
        backToHome: "Retour à l'Accueil",
        termsOfService: "Conditions d'Utilisation",
      },
    },
  },
  contextMenu: {
    propagateToImages: 'Propager vers d’autres fichiers du projet…',
    propagateSelectedToImages:
      'Propager la sélection ({{count}}) vers d’autres fichiers du projet…',
    propagateSelectedTracks:
      'Propager les microtubules sélectionnés ({{count}})',
    confirmPropagateSelected: 'Propager {{count}} microtubules sélectionnés ?',
    propagateSelectedDescription:
      'Cela remplace la forme de {{count}} microtubules sélectionnés dans toutes les images suivantes de la vidéo. Cette action est irréversible.',
    propagateTrack: 'Propager aux images suivantes',
    removeSomaAssignment: 'Retirer de {{soma}}',
    confirmPropagateTrack: 'Propager aux images suivantes ?',
    propagateTrackDescription:
      'Cela remplace la forme de ce microtubule dans toutes les images suivantes de la vidéo. Cette action est irréversible.',
    deleteTrack: 'Supprimer toute la trace',
    confirmDeleteTrack: 'Supprimer toute la trace du microtubule ?',
    deleteTrackDescription:
      'Cela supprime ce microtubule de toutes les {{count}} images de la vidéo. Cette action est irréversible.',
    deleteMicrotubule: 'Supprimer le microtubule…',
    deleteSelected: 'Supprimer {{count}} microtubules…',
    confirmDeleteSelected: 'Supprimer {{count}} microtubules ?',
    deleteSelectedDescription:
      'Supprime les {{count}} microtubules sélectionnés. Action irréversible.',
    confirmDeleteScopeSelected: 'Supprimer {{count}} microtubules ?',
    confirmDeleteScope: 'Supprimer ce microtubule ?',
    deleteScopeDescription:
      'Ce microtubule est suivi sur toute la vidéo. Le supprimer uniquement de l’image actuelle ou de toutes les images ? Cette action est irréversible.',
    deleteScopeSelectedDescription:
      'Les microtubules sélectionnés sont suivis sur toute la vidéo. Les supprimer uniquement de l’image actuelle ou de toutes les images ? Cette action est irréversible.',
    deleteScopeThisFrame: 'Cette image uniquement',
    deleteScopeAllFrames: 'Toutes les images',
    deleteScopeAllFramesCount: 'Les {{count}} images',
    editPolygon: 'Modifier le polygone',
    splitPolygon: 'Diviser le polygone',
    deletePolygon: 'Supprimer le polygone',
    confirmDeletePolygon: 'Êtes-vous sûr de vouloir supprimer ce polygone ?',
    deletePolygonDescription:
      'Cette action est irréversible. Le polygone sera définitivement supprimé de la segmentation.',
    duplicateVertex: 'Dupliquer le sommet',
    deleteVertex: 'Supprimer le sommet',
    editPolyline: 'Modifier la polyligne',
    deletePolyline: 'Supprimer la polyligne',
  },
  websocket: {
    reconnecting: 'Reconnexion au serveur...',
    reconnected: 'Connexion au serveur rétablie',
    connected: 'Connecté aux mises à jour en temps réel',
    disconnected: 'Déconnecté des mises à jour en temps réel',
  },
  metrics: {
    info: 'Les métriques sont évaluées uniquement pour les polygones externes. Les surfaces des polygones internes (trous) sont automatiquement soustraites des polygones externes correspondants.',
    area: 'Surface',
    perimeter: 'Périmètre',
    equivalentDiameter: 'Diamètre Équivalent',
    circularity: 'Circularité',
    feretMax: 'Feret Maximum',
    feretMin: 'Feret Minimum',
    compactness: 'Compacité',
    convexity: 'Convexité',
    solidity: 'Solidité',
    sphericity: 'Sphéricité',
    feretAspectRatio: "Rapport d'Aspect de Feret",
    disintegrationIndex: 'Indice de Désintégration',
    wassersteinW1: 'Wasserstein W1',
    referenceMode: 'Mode de Référence',
    totalSpheroidArea: 'Surface Totale des Sphéroïdes',
    coreArea: 'Surface du Noyau',
    invasionArea: "Surface d'Invasion",
    noPolygonsFound: "Aucun polygone trouvé pour l'analyse",
  },
  keyboardShortcuts: {
    title: 'Raccourcis Clavier',
    buttonLabel: 'Raccourcis',
    viewMode: 'Mode visualisation',
    editVertices: 'Mode édition des sommets',
    addPoints: 'Mode ajout de points',
    createPolygon: 'Créer un nouveau polygone',
    sliceMode: 'Mode découpage',
    deleteMode: 'Mode suppression',
    holdToAutoAdd: 'Maintenir pour ajout automatique de points',
    undo: 'Annuler',
    redo: 'Rétablir',
    deleteSelected: 'Supprimer le polygone sélectionné',
    cancelOperation: "Annuler l'opération actuelle",
    zoomIn: 'Zoom avant',
    zoomOut: 'Zoom arrière',
    resetView: 'Réinitialiser la vue',
    helperText:
      "Ces raccourcis fonctionnent dans l'éditeur de segmentation pour un travail plus rapide et plus pratique.",
  },
  accessibility: {
    toggleSidebar: 'Basculer la barre latérale',
    toggleMenu: 'Basculer le menu',
    selectLanguage: 'Sélectionner la langue',
    selectTheme: 'Sélectionner le thème',
    breadcrumb: "fil d'Ariane",
    pagination: 'pagination',
    close: 'Fermer',
    more: 'Plus',
    goToPreviousPage: 'Aller à la page précédente',
    goToNextPage: 'Aller à la page suivante',
    previousPage: 'Précédent',
    nextPage: 'Suivant',
    morePages: 'Plus de pages',
    previousSlide: 'Diapositive précédente',
    nextSlide: 'Diapositive suivante',
    gridView: 'Vue en grille',
    listView: 'Vue en liste',
  },
  sharing: {
    processingInvitation: "Traitement de l'invitation...",
    share: 'Partager',
    shared: 'Partagé',
    shareProject: 'Partager le projet',
    shareDescription:
      'Partager le projet "{{title}}" avec des collègues et collaborateurs',
    shareByEmail: 'Partager par e-mail',
    shareByLink: 'Partager par lien',
    emailAddress: 'Adresse e-mail',
    enterEmailPlaceholder: "Entrer l'adresse e-mail",
    sendInvitation: "Envoyer l'invitation",
    sending: 'Envoi en cours...',
    emailSent: 'Invitation par e-mail envoyée !',
    emailRequired: "L'adresse e-mail est requise",
    emailShareFailed: "Échec de l'envoi de l'invitation par e-mail",
    linkExpiry: 'Expiration du lien',
    neverExpires: "N'expire jamais",
    hours: 'heures',
    days: 'jours',
    generateLink: 'Générer le lien',
    linkCopied: 'Lien copié dans le presse-papiers !',
    sharedWithYou: 'Partagé avec vous',
    sharedBy: 'Partagé par :',
    sharedProjects: 'Projets partagés',
    noSharedProjects: "Aucun projet n'a été partagé avec vous",
    removeFromShared: 'Retirer des partagés',
    acceptInvitation: "Accepter l'invitation",
    invitationAccepted:
      'Invitation acceptée ! Le projet a été ajouté à votre tableau de bord.',
    generating: 'Génération...',
    linkGenerated: 'Lien de partage créé !',
    linkCopyFailed: 'Échec de la copie du lien',
    linkShareFailed: 'Échec de la génération du lien de partage',
    emailInvitations: 'Invitations par e-mail',
    shareLinks: 'Liens de partage',
    shareRevoked: 'Le partage a été révoqué',
    acceptedUsers: 'Utilisateurs acceptés',
    pendingInvitations: 'Invitations en attente',
    joinedViaLink: 'Rejoint via lien',
    activeShareLinks: 'Liens de partage actifs',
    joinedOn: 'Rejoint le',
    sentOn: 'Envoyé le',
    joinedViaLinkOn: 'Rejoint le',
    resendInvitation: "Renvoyer l'invitation",
    invitationResent: 'Invitation renvoyée avec succès',
    resendFailed: "Échec du renvoi de l'invitation",
    revokeAccess: "Révoquer l'accès",
    cancelInvitation: "Annuler l'invitation",
    revokeShareFailed: 'Échec de la révocation du partage',
    failedToLoadShares: 'Échec du chargement des partages',
    status: {
      pending: 'En attente',
      accepted: 'Accepté',
      revoked: 'Révoqué',
    },
    invitationExpired: 'Cette invitation a expiré',
    invitationInvalid: 'Invitation invalide',
    loginToAccept: 'Veuillez vous connecter pour accepter cette invitation',
    accepting: 'Acceptation',
    redirectingToProject: 'Redirection vers le projet',
    invitedEmail: 'E-mail invité',
    loadingShare: 'Chargement des informations de partage...',
    projectSharedBy: 'Projet partagé par',
    signInRequired: 'Connexion requise',
    signInToAccept: 'Veuillez vous connecter pour accepter cette invitation',
    signInButton: 'Se connecter',
    goToProject: 'Aller au Projet',
    backToHome: "Retour à l'Accueil",
    acceptFailed: "Échec de l'acceptation de l'invitation",
    differentEmail: 'Cette invitation est pour une adresse e-mail différente',
  },
  error: 'Erreur',
  segmentationEditor: {
    reloadingSegmentation: 'Rechargement de la segmentation...',
    loadingFrame: 'Chargement de la trame...',
    segmenting: 'Segmentation en cours...',
    waitingInQueue: 'En attente dans la file...',
    retryingLoad: 'Problème de chargement. Nouvelle tentative...',
    error: {
      title: 'Erreur de Segmentation',
      description:
        "Une erreur s'est produite lors du chargement des données de segmentation. Cela pourrait être dû à des problèmes de réseau ou de serveur.",
      errorDetails: "Détails de l'Erreur",
      tryAgain: 'Réessayer',
      unsavedChanges: 'Modifications non sauvegardées',
      imageLoadFailed:
        "Échec du chargement de l'image. Veuillez actualiser la page pour réessayer.",
    },
    export: {
      exportAllMetrics: 'Exporter toutes les métriques en XLSX',
      exportUnavailable: 'Exportation Non Disponible',
      loading: 'Chargement...',
    },
  },
  footer: {
    appName: 'SpheroSeg',
    description:
      "Plateforme de segmentation et d'analyse d'images de microscopie pour les chercheurs biomédicaux — sphéroïdes, cicatrisation, spermatozoïdes, microcapsules, microtubules et neurones, avec des outils alimentés par IA de l'image à la mesure.",
    contact: 'Contact',
    institution: 'Institution',
    institutionName: 'ÚTIA AV ČR',
    address: 'Adresse',
    addressText: 'Pod Vodárenskou věží 4, 182 08 Prague 8',
    resources: 'Ressources',
    documentation: 'Documentation',
    features: 'Fonctionnalités',
    tutorials: 'Tutoriels',
    research: 'Recherche',
    legal: 'Légal',
    termsOfService: "Conditions d'utilisation",
    privacyPolicy: 'Politique de confidentialité',
    contactUs: 'Nous contacter',
    developedAt: 'Développé à',
    designBy: 'Design par',
  },
  filopodiaTracks: {
    title: 'Traces',
    resetHint: 'Réinitialiser la vue des traces',
    trails: 'Traînées',
    tail: 'Images en arrière',
    head: 'Images en avant',
    width: 'Largeur de la traînée',
    hideEnded: 'Masquer les traînées des traces terminées',
    anchor: 'Suivre',
    anchorTip: 'Pointe',
    anchorMiddle: 'Milieu',
    numbers: 'Numéros des traces',
    fill: 'Remplissage du contour',
    colorBy: 'Colorer par',
    colorTrack: 'Trace',
    colorLength: 'Longueur',
    colorDuration: 'Durée',
    frames: '{{count}} im.',
    minFrames: 'Durée minimale (images)',
    onlySelected: 'Seulement la trace sélectionnée',
    loadFailed: 'Impossible de charger les traces.',
    refreshFailed:
      'Impossible de recharger les traces. Leur dernier état connu est affiché.',
    empty:
      'Pas encore de traces. Elles apparaissent quand toutes les images sont segmentées et que le suivi de la vidéo est terminé.',
    sort: 'Trier par',
    sortNumber: 'Numéro',
    sortStart: 'Première image',
    sortDuration: 'Durée',
    sortLength: 'Longueur moyenne',
    rowHint:
      '{{id}}, images {{from}}–{{to}}. Cliquez pour la sélectionner, ou sur sa chronologie pour aller à cette image.',
    untracked: 'Contours sans trace dans cette vidéo : {{count}}.',
    selected: 'Trace {{number}}',
    goFirst: 'Aller à sa première image',
    goLast: 'Aller à sa dernière image',
    deselect: 'Désélectionner',
    detailFrames: 'Images',
    detailMissing: 'Images manquantes',
    detailLength: 'Longueur moyenne (min–max)',
    detailNow: 'Longueur sur cette image',
    estimate:
      'Les longueurs sont estimées à partir des contours enregistrés, pour la visualisation. Pour mesurer, utilisez l’export.',
  },
  microtubule: {
    instancePanel: 'Instances de microtubules',
    instance: 'Microtubule',
    hideInstance: 'Masquer le microtubule',
    showInstance: 'Afficher le microtubule',
    renameInstance: 'Renommer le microtubule',
    hideAll: 'Tout masquer',
    showAll: 'Tout afficher',
    type: {
      set: 'Définir le type',
      setForSelected: 'Définir le type pour {{count}} sélectionnés',
      none: 'Aucun',
      newLabel: 'Nouveau label…',
      renameLabel: 'Renommer le label',
      deleteLabel: 'Supprimer le label',
      manageLabels: 'Labels de type',
      labelName: 'Nom',
      labelNamePlaceholder: 'ex. alpha-tubuline',
      labelColor: 'Couleur',
      labelDialogDescription:
        'Nommez le type de tubuline et choisissez une couleur.',
      updated: 'Type de microtubule mis à jour',
      updateFailed: 'Échec de la mise à jour du type de microtubule',
      createFailed: 'Échec de la création du label',
      renameFailed: 'Échec du renommage du label',
      deleteFailed: 'Échec de la suppression du label',
      loadFailed: 'Échec du chargement des labels de type',
      duplicateName: 'Un label portant ce nom existe déjà',
    },
    color: {
      label: 'Couleur :',
      byInstance: 'Instance',
      byLabel: 'Label',
    },
  },
  sperm: {
    instancePanel: 'Instances de spermatozoïdes',
    instance: 'Spermatozoïde',
    newInstance: 'Nouvelle instance',
    unassigned: 'Non assigné',
    unclassified: 'Non classifié',
    part: {
      head: 'Tête',
      midpiece: 'Pièce intermédiaire',
      tail: 'Queue',
    },
    setAsHead: 'Définir comme tête',
    setAsMidpiece: 'Définir comme pièce intermédiaire',
    setAsTail: 'Définir comme queue',
    assignTo: 'Assigner à',
    export: {
      description:
        'Exporter les mesures de morphologie spermatique (longueurs de la tête, de la pièce intermédiaire et de la queue) vers Excel.',
      calibration: 'Facteur de calibration',
      instances: 'instances',
      polylines: 'polylignes',
      button: 'Exporter les métriques des spermatozoïdes',
      failed: "Échec de l'export des métriques des spermatozoïdes",
    },
  },
  feedback: {
    buttonTitle: 'Envoyer un retour',
    buttonLabel: 'Signaler un bug ou une idée',
    buttonAriaLabel: 'Ouvrir le formulaire de retour',
    title: 'Envoyer un retour',
    subtitle:
      'Trouvé un bug ou une idée ? Dites-le nous — nous lisons chaque rapport.',
    typeBug: 'Rapport de bug',
    typeFeature: 'Demande de fonctionnalité',
    titleLabel: 'Titre',
    titlePlaceholder: 'Résumé court',
    bodyLabel: 'Détails',
    bodyPlaceholder:
      "Étapes pour reproduire, ce que vous attendiez, captures d'écran si pertinent...",
    submit: 'Envoyer',
    submittedSuccess: 'Merci ! Votre retour a été envoyé.',
    submitFailed: "Impossible d'envoyer le retour",
    submittedNoEmail:
      'Merci ! Votre retour a été enregistré (la notification par e-mail est en attente).',
    attachmentStoreFailed:
      "Votre rapport a été envoyé, mais le fichier joint n'a pas pu être stocké — veuillez réessayer de le joindre.",
    attachmentPrompt:
      "Glissez un fichier ici, ou cliquez pour sélectionner — une capture d'écran ou la vidéo/ND2 concernée par votre rapport (jusqu'à 50 Go)",
    attachmentTooLarge: 'Fichier trop volumineux — limite 50 Go',
    attachmentInvalidType:
      'Type de fichier non pris en charge (image, vidéo ou ND2 uniquement)',
    removeAttachment: 'Supprimer la pièce jointe',
    uploading: 'Téléversement…',
  },
  editor: {
    channelSwitcher: {
      title: 'Canaux',
      detectionSource: 'Source de segmentation',
    },
    kymograph: {
      title: 'Kymographe',
      sourceChannel: 'Canal source',
      computing: 'Calcul du kymographe…',
      downloadPng: 'PNG',
      showKymograph: 'Afficher le kymographe',
      axisTime: 'Temps (images)',
      axisAlong: 'Le long du microtubule (px) →',
      zoomIn: 'Zoom avant',
      zoomOut: 'Zoom arrière',
      fit: 'Ajuster à la vue',
      empty: 'Impossible de calculer le kymographe.',
      velocityComputing: 'Analyse des vitesses…',
      widthLabel: "Largeur d'intensité",
      widthHint:
        "Largeur (px) de la bande échantillonnée autour de chaque trajectoire pour le signal vs. l'intensité de fond.",
      minIntensityLabel: 'Intensité min.',
      minIntensityHint:
        "Masquer les trajectoires plus faibles que ce nombre d'unités d'intensité brutes au-dessus de leur propre fond local. Absolu — indépendant de la mise à l'échelle d'affichage — mais non comparable entre canaux. Vide ou 0 affiche tout.",
      lineWidthLabel: 'Largeur de ligne',
      lineWidthHint:
        'Largeur (px) de la ligne échantillonnée le long du microtubule, mesurée en travers. 1 échantillonne un seul pixel.',
      lineReduceLabel: 'Sur la largeur',
      lineReduceHint:
        'Comment les pixels sur la largeur de la ligne deviennent une seule valeur. La moyenne correspond à ImageJ ; le maximum est plus lumineux mais biaisé par des pixels chauds isolés.',
      lineReduceMean: 'Moyenne',
      lineReduceMax: 'Maximum',
      colVelocity: 'Vitesse nette',
      colRunLength: 'Longueur de segment (µm)',
      colRunTime: 'Durée de segment (s)',
      colIntensity: 'Intensité (signal−fond)',
      colEdge: 'Bord',
      colBright: 'Luminosité',
      brightHint:
        'Intensité aberrante — probablement un agrégat de plusieurs moteurs, pas un seul moteur.',
      colSnr: 'SNR',
      edge: {
        left: 'Atteint le bord gauche (continue au-delà du microtubule)',
        right: 'Atteint le bord droit (continue au-delà du microtubule)',
        both: 'Atteint les deux bords',
        none: "Reste à l'intérieur du microtubule",
      },
      timeEdge: {
        first:
          "Atteint la première trame (a pu commencer avant l'enregistrement)",
        last: "Atteint la dernière trame (peut se poursuivre après l'enregistrement)",
        both: 'Atteint la première et la dernière trame',
        none: "Commence et se termine pendant l'enregistrement",
      },
      noBlobs: 'Aucune particule en mouvement détectée',
      velocityFailed: 'La détection de vitesse a échoué.',
      filteredHidden:
        '{{count}} trajectoire(s) non processive(s) en dessous de 0.01 µm/s masquée(s).',
      dimHidden:
        '{{count}} trajectoire(s) sous {{threshold}} unités au-dessus du fond masquée(s).',
      unmeasuredKept:
        '{{count}} trajectoire(s) n’ont pas pu être mesurées — le seuil d’intensité ne leur a pas été appliqué.',
      downloadTracks: 'CSV de vitesse',
      uncalibrated:
        "Pas de calibration taille de pixel / intervalle d'images — vitesses en px/image.",
    },
    channels: {
      toggleVisibility: 'Basculer la visibilité du canal',
      editColor: 'Modifier la couleur',
      opacity: 'Opacité du canal',
      renameHint: 'Double-cliquez pour renommer',
      renameFailed: 'Échec du renommage',
      renameTooLong: 'Nom trop long (max 128 caractères)',
      colorDialog: {
        title: 'Couleur du canal :',
        description:
          'Choisissez comment ce canal teinte la superposition composite. Le blanc conserve l’échelle de gris sous-jacente.',
        customLabel: 'Personnalisé',
      },
    },
    windowLevel: {
      title: 'Affichage',
      channel: 'Canal',
      min: 'Min',
      max: 'Max',
      brightness: 'Luminosité',
      contrast: 'Contraste',
      reset: 'Réinitialiser',
      histogram: 'Histogramme',
      auto: 'Auto',
      autoHint:
        'Ajuste Min et Max à cette image, comme Auto dans ImageJ. Appuyez à nouveau pour saturer davantage.',
      smooth: 'Lisser l’image',
      smoothHint:
        'Fond les pixels voisins lors du zoom. Désactivez-le pour voir chaque pixel de l’image comme un carré net.',
    },
    frameNavigation: {
      frame: 'Image',
      play: 'Lecture',
      pause: 'Pause',
      buffering: 'Mise en mémoire tampon…',
    },
  },

  folders: {
    folder: 'Dossier',
    home: 'Accueil',
    newFolder: 'Nouveau dossier',
    createFolder: 'Créer un dossier',
    create: 'Créer',
    folderName: 'Nom du dossier',
    folderNamePlaceholder: 'ex. Expérience A',
    rename: 'Renommer',
    renameFolder: 'Renommer le dossier',
    deleteFolder: 'Supprimer le dossier',
    deleteFolderConfirm:
      'Supprimer le dossier « {{name}} » ? Cette action supprimera définitivement {{projects}} projet(s) et {{subfolders}} sous-dossier(s). {{shared}} projet(s) partagé(s) retourneront à la racine.',
    moveTo: 'Déplacer vers…',
    moveToRoot: 'Racine (sans dossier)',
    openFolder: 'Ouvrir le dossier {{name}}',
    empty: 'Dossier vide',
    created: 'Dossier créé',
    renamed: 'Dossier renommé',
    deleted: 'Dossier supprimé',
    moved: 'Déplacé avec succès',
    moveSkipped: "Déplacement ignoré — pas d'accès au projet",
    movePartial:
      "{{moved}} projet(s) déplacé(s) ; {{skipped}} ignoré(s) (pas d'accès)",
    moveAllSkipped: "{{count}} projet(s) ignoré(s) — pas d'accès",
    deletePartial:
      '{{deleted}} projet(s) supprimé(s) ; {{failed}} échoué(s). Dossier conservé ; réessayez.',
    duplicateName: 'Un dossier portant ce nom existe déjà ici',
    cannotMoveIntoSelf:
      'Un dossier ne peut pas être déplacé dans lui-même ou dans son propre sous-dossier',
  },
  automatedEssays: {
    rerun: 'Relancer',
    rerunHint:
      'Relance ce dossier à partir des fichiers déjà présents sur le serveur — aucun nouvel envoi nécessaire. Les fichiers téléversés sont conservés 30 jours après un traitement, et tant qu’un canal enregistré ou un puits n’a pas été mesuré, ou qu’un canal n’a pas de rôle.',
    rerunStarted: "Le traitement a été remis en file d'attente.",
    rerunFailed: 'Impossible de relancer le traitement.',
    rerunNotMeasurable:
      'Ce dossier ne peut pas être mesuré, donc rien n’a été lancé ; sa carte indique pourquoi.',
    rerunUnavailable:
      'Le service d’analyse n’a pas pu lire le dossier pour le moment ; rien n’a été lancé et le traitement reste inchangé. Réessayez plus tard.',
    rerunInputGone:
      'Les fichiers téléversés ne sont plus stockés, ce dossier ne peut donc pas être relancé. Téléversez-le à nouveau pour le mesurer.',
    rerunConfirm:
      'Relancer ce dossier ? Les fichiers déjà stockés sur le serveur seront utilisés.',
    rerunConfirmReplace:
      "Relancer ce dossier ? Le résultat actuel sera remplacé — téléchargez-le d'abord si vous souhaitez le conserver.",
    navLabel: 'Essais automatisés',
    title: 'Essais automatisés',
    subtitle:
      'Téléversez un dossier d’enregistrements de puits .nd2 pour mesurer la longueur et l’intensité des microtubules de chaque puits.',
    dragFolder: 'Glissez ici un dossier de puits .nd2',
    dropHere: 'Déposez le dossier pour l’ajouter',
    selectFolder: 'Sélectionner un dossier',
    onlyNd2: 'Seuls les enregistrements de puits .nd2 sont traités.',
    filesSelected: '{{count}} fichier(s) .nd2 sélectionné(s)',
    clear: 'Effacer',
    uploadAndProcess: 'Téléverser et traiter',
    flatField: 'Corriger l’éclairage inégal (flat field)',
    flatFieldHint:
      'Mesure, à partir des images de solution du canal, l’éclairement de chaque point du champ et divise par ce profil les intensités après soustraction du fond : un microtubule dans un coin donne la même valeur qu’au centre. Les colonnes d’intensité brutes restent inchangées ; un canal sans images de solution n’est pas corrigé.',
    uploading: 'Téléversement… {{percent}} %',
    jobStarted: 'Téléversement terminé — traitement démarré',
    uploadFailed: 'Échec du téléversement',
    downloadFailed: 'Impossible de démarrer le téléchargement',
    yourRuns: 'Vos exécutions',
    noRuns:
      'Aucune exécution pour l’instant. Téléversez un dossier pour commencer.',
    fileCount: '{{count}} fichier(s)',
    mtCount: '{{count}} microtubules',
    deviceDegraded: 'CPU (GPU indisponible)',
    deviceDegradedHint:
      "Cette exécution devait utiliser le GPU mais n'a pas pu y accéder ; elle s'est donc déroulée sur le CPU et a pris beaucoup plus de temps. Merci de le signaler.",
    deviceBusy: 'CPU (GPU occupé)',
    deviceBusyHint:
      "Le GPU partagé est resté occupé pendant toute l'attente ; cette exécution s'est donc déroulée sur le CPU et a pris plus de temps. Rien d'anormal, inutile de le signaler.",
    download: 'Télécharger',
    delete: 'Supprimer',
    deleteConfirm:
      'Supprimer ce traitement et ses fichiers téléversés ? Cette action est irréversible.',
    deleteConfirmKept:
      'Le traitement a laissé un canal enregistré ou un puits non mesuré, et ces fichiers en sont la seule copie.',
    deleteConfirmZip:
      'Le ZIP des résultats est aussi supprimé ; téléchargez-le d’abord si vous voulez le conserver.',
    deleteFailed: 'Impossible de supprimer l’exécution',
    noNd2Found: 'Aucun enregistrement .nd2 trouvé dans ce dossier',
    someIgnored:
      'Utilisation de {{kept}} fichiers sur {{total}} (seul .nd2 est traité)',
    tooManyFiles:
      '{{count}} fichiers sélectionnés, mais {{max}} au maximum peuvent être téléversés en une fois. Téléversez le dossier en plusieurs parties.',
    answerChannels: 'Répondre',
    awaitingChannels:
      'Ce dossier a besoin de réponses sur ses canaux avant de pouvoir être mesuré. Rien ne s’exécute tant que vous n’avez pas répondu.',
    stoppedForChannels:
      'Cette exécution s’est arrêtée parce que le dossier a besoin de réponses sur ses canaux. Répondez pour la lancer ; les fichiers importés sont toujours conservés.',
    channelsAsked:
      'Import terminé — répondez aux questions sur les canaux du dossier pour lancer l’exécution.',
    notMeasurable:
      'Import terminé, mais ce dossier ne peut pas être mesuré ; sa carte indique pourquoi.',
    channelsPending:
      'Import terminé — le serveur n’a pas encore pu lire les canaux du dossier. Il continue d’essayer, puis lance le traitement lui-même ou vous pose les questions sur la carte de la tâche.',
    awaitingChannelsPending:
      'En attente que le serveur puisse lire les canaux du dossier. Le traitement démarre ensuite tout seul, ou les questions vous sont posées ici.',
    channelsChanged:
      'Les questions sur ce dossier ont changé depuis son dernier traitement (l’analyse a été mise à jour). Répondez aux nouvelles questions pour le relancer ; rien ne s’exécute tant que vous n’avez pas répondu.',
    rerunChannelsAsked:
      'Rien n’a été lancé : le dossier pose maintenant des questions sur ses canaux. Répondez-y pour le relancer.',
    notice: {
      unmeasured:
        '{{channel}} a été enregistré mais pas mesuré. Les fichiers bruts sont conservés jusqu’à ce que vous supprimiez le traitement.',
      noSolution:
        'Aucun canal de solution pour {{channel}} : la colonne de solution est vide, ses intensités ne peuvent donc pas être corrigées de l’éclairage inégal.',
      focusUncalibrated:
        '{{channel}} : le contrôle de la mise au point n’est pas calibré pour ce canal, scores uniquement.',
      saturated:
        '{{channel}} : {{p}} % des pixels sous les microtubules sont saturés.',
      noMicrotubules: 'Puits sans microtubules ({{count}}) : {{wells}}.',
      layoutRefused:
        'Canaux sans rôle ({{count}}) : {{channels}}. Il leur en faut un avant que ce dossier puisse être mesuré. Rien n’a été mesuré ; les fichiers bruts sont conservés.',
      mainChannel:
        'results.csv contient {{channel}} ({{rule}}). Chaque autre canal mesuré a son propre tableau.',
      wellsNotMeasured:
        'Non mesuré, {{reason}} : {{wells}}. Les fichiers bruts sont conservés jusqu’à ce que vous supprimiez le traitement.',
      flatField:
        '{{channel}} : intensités corrigées de l’éclairage inégal à partir de {{solution}} (images : {{count}}, coins à {{corner}} % du centre, profil {{profile}}).',
      flatNotApplied:
        '{{channel}} : intensités non corrigées de l’éclairage inégal, {{reason}}.',
      wellsSkipped:
        'Puits écartés selon votre réponse ({{count}}) : {{wells}}.',
      answerNoLongerApplies:
        'Une réponse antérieure n’a pas été utilisée, car le dossier ne la demande plus : {{reason}}.',
    },
    noticeRule: {
      lowestWavelength: 'longueur d’onde la plus basse, choisie sans demander',
      answer: 'votre choix',
      memory: 'repris d’un dossier précédent',
      onlyMeasurable: 'le seul canal mesuré que possèdent les puits mesurés',
    },
    wellReason: {
      recordedTwice:
        'enregistré deux fois et personne n’a choisi quel enregistrement compte',
      missingPart: 'sans {{channels}}, que les autres puits ont',
      filesDoNotFit:
        'les fichiers ne forment pas un seul enregistrement ou montrent d’autres positions ou une autre taille d’image',
      untimed:
        'enregistré plus d’une fois, et les fichiers ne peuvent pas être appariés par heure d’acquisition (aucune heure utilisable dans {{files}})',
      framesDiffer: 'les canaux mesurés n’ont pas le même nombre d’images',
      unreadable:
        'un fichier n’a pas pu être lu, ou les fichiers ne montrent pas les mêmes champs',
      segmentationFailed: 'la segmentation a échoué à chaque position',
      other: 'pour une autre raison',
    },
    flatReason: {
      noSolution: 'il n’y a pas de canal de solution',
      weakSolution:
        'les images de solution sont trop faibles pour un profil fiable : une petite erreur sur l’offset de la caméra le fausserait',
      badFit:
        'les images de solution ne donnent pas de profil d’éclairage utilisable',
      notSmooth:
        'les images de solution ne sont pas lisses (une bulle, un bord ou une impureté)',
      saturated: 'les images de solution sont saturées (surexposées)',
      offsetMismatch:
        'les images de solution ont été acquises avec un autre réglage de la caméra',
      otherLine:
        'le canal de solution choisi pour lui n’indique pas la même raie laser',
      other: 'les images de solution n’ont pas pu être utilisées',
    },
    answerReason: {
      roleByRule:
        'le rôle de {{target}}, réponse « {{answer}} » ; les règles le fixent désormais',
      oneMainChannel:
        'le canal principal, réponse « {{answer}} » ; {{main}} est désormais le seul canal mesuré que les puits mesurés contiennent',
      partnerByRule:
        'le canal de solution de {{target}}, réponse « {{answer}} » ; les règles l’associent désormais à {{solution}}',
      noPartner:
        'le canal de solution de {{target}}, réponse « {{answer}} » ; selon les règles, il n’en a désormais aucun',
      notMeasured:
        'le canal de solution de {{target}}, réponse « {{answer}} » ; {{target}} n’est plus mesuré',
      wellComplete:
        'puits {{target}}, réponse « {{answer}} » ; il ne manque plus aucun canal que l’analyse lit, il n’est donc pas écarté',
      wellRefused:
        'puits {{target}}, réponse « {{answer}} » ; le puits ne peut pas être mesuré (voir la ligne sur les puits non mesurés)',
      notAsked: '{{question}} {{target}}, réponse « {{answer}} »',
    },
    channels: {
      title: 'Canaux de {{name}}',
      titleUnnamed: 'Canaux du dossier importé',
      intro:
        'Répondez à ces questions sur les canaux du dossier. L’exécution démarre dès qu’il ne reste plus rien à demander ; d’ici là, rien n’est mesuré.',
      nextRound:
        'Vos réponses ont réglé les questions précédentes ; celles-ci en découlent.',
      loading: 'Lecture du dossier…',
      colChannel: 'Canal',
      colRole: 'Rôle',
      roleOpen: 'à préciser',
      role: {
        trace: 'tracé (les microtubules y sont détectés)',
        measure: 'mesure (intensité sous les microtubules)',
        solution: 'solution (signal dans la solution)',
        skip: 'ignorer (non utilisé)',
      },
      by: {
        rule: 'd’après son nom',
        user: 'votre réponse',
        memory: 'mémorisé',
        default: 'par défaut',
      },
      reason: {
        unknown: 'son nom ne dit pas ce qu’il est',
        two_roles: 'son nom indique plus d’un rôle',
        conflict_config: 'son nom et sa configuration optique se contredisent',
        conflict_light: 'son nom et son trajet lumineux se contredisent',
        conflict_wavelength:
          'son nom et sa longueur d’onde d’excitation se contredisent',
        two_trace: 'plus d’un canal ressemble au canal de tracé',
        no_trace: 'aucun canal n’a été reconnu comme canal de tracé',
        twice_in_file:
          'il est enregistré deux fois dans un fichier, il ne peut donc qu’être ignoré',
        only_refused_wells:
          'seuls des puits dont les fichiers sont illisibles ou ne forment pas un seul enregistrement le contiennent ; aucun puits mesuré ne l’a, il ne peut donc qu’être ignoré',
        other: 'son rôle n’est pas clair',
      },
      q1: 'Qu’est-ce que {{name}} ?',
      q2: 'Quel canal va dans results.csv ? Chaque autre canal mesuré a sa propre table.',
      q3: 'Quel canal de solution correspond à {{channel}} ?',
      q3None: 'aucun (la colonne de solution reste vide)',
      q5: 'Le puits {{well}} a été enregistré plus d’une fois. Quel enregistrement compte ?',
      q5Recording: 'enregistrement {{n}}',
      q5Both: 'les deux',
      q5Detail: '{{time}} · positions : {{positions}} · {{files}}',
      timeUnknown: 'heure non enregistrée',
      q6: 'Il manque {{channels}} au puits {{well}}.',
      q6Measure: 'mesurer ce qu’il contient',
      q6Skip: 'ne pas mesurer le puits',
      q6TraceMissing:
        'Sans canal sur lequel trouver les microtubules, le puits ne peut que rester non mesuré.',
      q6MainMissing:
        'Sans {{channel}}, le canal principal (celui de results.csv), le puits ne peut que rester non mesuré.',
      allWells: 'Les {{count}} puits :',
      suggested: {
        lowestWavelength: 'suggestion : la plus courte longueur d’onde',
        noSolution: 'suggestion : pas de canal de solution',
        other: 'suggestion',
      },
      submit: 'Envoyer les réponses',
      later: 'Répondre plus tard',
      started: 'Réponses enregistrées — l’exécution a démarré.',
      invalid: 'Ces réponses ne correspondent pas à ce dossier :',
      failed: 'Les réponses n’ont pas pu être enregistrées. Réessayez.',
      unavailable:
        'Le dossier ne peut pas être lu pour le moment. Réessayez plus tard ; la tâche continue d’attendre.',
      inputGone:
        'Les fichiers importés ne sont plus conservés, il n’est donc plus possible de répondre aux questions.',
      changed:
        'Cette tâche a changé entre-temps. Fermez cette fenêtre et rouvrez-la.',
      questionsChanged:
        'Les questions sur ce dossier ont changé depuis qu’elles ont été posées (l’analyse a été mise à jour). Répondez aux nouvelles :',
      nothingToAsk:
        'Le traitement s’est arrêté pour des questions sur les canaux, mais le dossier, relu, n’en pose aucune. Relancez-le : le traitement relit le dossier.',
      answersIgnored:
        'Le service d’analyse a pris le traitement sans vos réponses (il est antérieur aux questions sur les canaux), la tâche est donc marquée en échec. Relancez-la une fois le service mis à jour.',
      startedNoQuestions:
        'Le serveur a lu les canaux du dossier : il n’y a rien à répondre, et le traitement a démarré.',
    },
    error: {
      emptyOutput:
        'Le traitement s’est terminé sans aucune mesure dans results.csv, donc rien n’a été empaqueté. Relancez-le — les fichiers téléversés sont toujours stockés.',
      channelsExpired:
        'Personne n’a répondu aux questions sur les canaux de ce dossier avant l’expiration de ses fichiers importés, qui ont été supprimés. Importez de nouveau le dossier pour le mesurer.',
      channelsUnread:
        'Le serveur n’a pas pu lire les canaux de ce dossier pendant 6 heures, rien n’a donc été lancé. Utilisez « Relancer » pour réessayer ; les fichiers importés sont toujours conservés.',
      answersIgnored:
        'Le service d’analyse a pris ce traitement sans vos réponses sur les canaux (il est antérieur aux questions), son résultat n’est donc pas utilisé. Relancez-le une fois le service mis à jour.',
    },
    status: {
      queued: 'En file d’attente',
      running: 'Traitement',
      completed: 'Terminé',
      failed: 'Échec',
      awaiting_channels: 'En attente de réponses',
      readingChannels: 'Lecture des canaux',
    },
  },
  kymographEditor: {
    openFromVideoEditor: 'Kymographes',
    viewer: {
      panHint:
        'Molette pour zoomer · faites glisser une zone vide (outil Sélectionner) ou avec le bouton du milieu pour déplacer',
    },
    source: {
      auto: 'Auto',
      edited: 'Modifiée',
      manual: 'Manuelle',
    },
    overlay: {
      trajectoryTitle: 'Trajectoire {{n}} ({{source}})',
      changedFrame: 'Le microtubule a changé sur cette image',
      extendFromEnd:
        'Cliquez pour prolonger la trajectoire depuis cette extrémité',
    },
    metrics: {
      title: 'Mesures',
      colSource: 'Source',
      pending: 'Mise à jour…',
      unmeasured:
        'Non mesurée : moins de 2 points se trouvent sur les images actuelles.',
      empty: 'Aucune trajectoire sur ce kymographe.',
    },
    trackList: {
      empty:
        'Cette vidéo n’a aucun microtubule suivi. Utilisez « Afficher le kymographe » sur une polyligne dans l’éditeur vidéo pour en voir une non suivie.',
      edited: 'Modifié',
      needsReview: 'À vérifier',
      frames: 'Images {{first}}–{{last}}',
      untracked: 'Polyligne non suivie · image {{frame}}',
      untrackedNoFrame: 'Polyligne non suivie',
      orphansTitle: 'Modifications orphelines',
      orphansHint:
        'Ces trajectoires enregistrées ont perdu leur microtubule lorsque le suivi de la vidéo a été refait. Rattachez-les au microtubule ouvert ou supprimez-les. Elles ne sont pas exportées.',
      orphanSummary:
        '{{channel}} · trajectoires : {{count}} · à partir de l’image {{frame}}',
      orphanSummaryFrameDeleted:
        '{{channel}} · trajectoires : {{count}} · à partir d’une image supprimée',
      attachHere: 'Rattacher à {{label}}',
      attachBlocked:
        '{{label}} a déjà des trajectoires enregistrées sur {{channel}}',
      attachDirty: 'Enregistrez ou annulez d’abord vos modifications',
      attachPending:
        'La vidéo est encore en cours de segmentation ou de suivi. Ces trajectoires peuvent revenir d’elles-mêmes à leur microtubule. Elles pourront être rattachées une fois cela terminé ; rechargez alors cette page.',
      delete: 'Supprimer',
      confirmDeleteTitle: 'Supprimer ces trajectoires orphelines ?',
      confirmDeleteBody:
        'Elles sont supprimées pour tous les membres de ce projet. Cette action est irréversible.',
    },
    unsaved: {
      title: 'Enregistrer les modifications des trajectoires ?',
      description:
        'Les trajectoires de ce kymographe ont des modifications non enregistrées. Si vous continuez sans enregistrer, elles seront perdues.',
      saveAndContinue: 'Enregistrer et continuer',
      discard: 'Abandonner les modifications',
    },
    conflict: {
      title: 'Quelqu’un d’autre a modifié ces trajectoires',
      body: 'Un autre utilisateur a enregistré ce kymographe après que vous l’avez ouvert. Rechargez pour voir sa version ; vos modifications non enregistrées ici seront abandonnées.',
      geometryTitle: 'Le microtubule a changé dans la vidéo',
      geometryBody:
        'Le microtubule a changé dans la vidéo après le chargement de ce kymographe. Rechargez pour voir le kymographe actuel ; vos modifications non enregistrées ici seront abandonnées.',
      keepEditing: 'Continuer à modifier',
      reload: 'Recharger',
      leftBehind:
        'La dernière modification de trajectoires faite avant de quitter ce kymographe n’a pas pu être enregistrée.',
      existsTitle: 'Ce microtubule a déjà des trajectoires enregistrées',
      existsBody:
        'Rattachez les trajectoires orphelines à un microtubule qui n’en a aucune sur ce canal, ou supprimez d’abord l’un des ensembles.',
      orphanTitle: 'Ces trajectoires orphelines ont changé',
      orphanBody:
        'Quelqu’un les a modifiées ou supprimées après que cette page les a listées, ou elles ont retrouvé leur microtubule. Rechargez la liste pour les voir telles qu’elles sont maintenant ; le kymographe ouvert ici conserve ses modifications.',
      orphanHoldsTrack:
        'Des modifications antérieures de ce microtubule sur ce canal figurent dans Modifications orphelines. Rattachez-les ici (annulez d’abord vos modifications) ou supprimez-les, puis réessayez. Vos modifications non enregistrées sont conservées.',
      orphanedMeanwhile:
        'Non accepté : aucun microtubule de la vidéo ne correspond plus à ces trajectoires ; elles ont donc été déplacées dans Modifications orphelines. Depuis cette liste, rattachez-les à un microtubule ou supprimez-les.',
    },
    shortcuts: {
      categories: {
        tools: 'Outils',
        edit: 'Édition',
        view: 'Affichage',
        navigation: 'Navigation',
      },
      select: 'Sélectionner des trajectoires et des sommets',
      draw: 'Dessiner une trajectoire : cliquez pour ajouter des points, double-cliquez ou appuyez sur Entrée pour terminer. Commencez sur une extrémité de la trajectoire sélectionnée pour la prolonger',
      split:
        'Couper : cliquez sur une trajectoire, puis sur deux points d’une ligne qui la traverse',
      merge:
        'Fusionner : cliquez sur un point d’une trajectoire, puis sur une autre',
      deleteTrajectory: 'Supprimer la trajectoire sélectionnée',
      deleteVertex: 'Supprimer un sommet',
      insertVertex: 'Insérer un sommet sur la trajectoire sélectionnée',
      undo: 'Annuler',
      redo: 'Rétablir',
      save: 'Enregistrer',
      prevTrack: 'Microtubule précédent',
      nextTrack: 'Microtubule suivant',
      finishDraft:
        'Terminer la trajectoire ou le prolongement en cours de dessin',
      cancel: 'Annuler le dessin, la fusion ou la coupe',
      rightClickVertex: 'Clic droit sur un sommet',
      shiftClickSegment: 'Maj+clic sur un segment',
      deleteTool:
        'Outil Supprimer : cliquez sur une trajectoire pour la supprimer',
      cycleTools: 'Outil suivant',
      cycleToolsBack: 'Outil précédent',
      zoomIn: 'Zoom avant',
      zoomOut: 'Zoom arrière',
      fit: 'Ajuster à la vue',
      toggleTrajectories: 'Afficher ou masquer les trajectoires',
      help: 'Afficher les raccourcis clavier',
      footerNote:
        'Ces raccourcis fonctionnent dans l’éditeur de kymographes lorsque vous ne saisissez pas de texte dans un champ et ne choisissez pas dans une liste ouverte.',
    },
    rail: {
      select: 'Sélectionner',
      draw: 'Dessiner une trajectoire',
      split: 'Couper',
      merge: 'Fusionner',
      delete: 'Supprimer la trajectoire',
    },
    sidebar: {
      trajectories: 'Trajectoires',
    },
    trajectories: {
      hide: 'Masquer les trajectoires',
      show: 'Afficher les trajectoires',
      hiddenNote:
        'Les trajectoires sont masquées. Appuyez sur {{key}} ou sur l’œil pour les afficher ; choisir un outil les affiche aussi. D’ici là, Suppr, Annuler et Rétablir attendent.',
      historyHidden: 'Affichez les trajectoires pour annuler ou rétablir',
    },
    display: {
      autoHint:
        'Ajuste Min et Max à ce kymographe, comme Auto dans ImageJ. Appuyez à nouveau pour saturer davantage.',
      windowUnavailable:
        'Min et Max ont besoin des intensités brutes du kymographe, que ce serveur n’envoie pas encore. Luminosité et Contraste restent actifs.',
      windowFailed:
        'Les intensités brutes de ce kymographe n’ont pas pu être lues : Min et Max ne sont pas disponibles. Luminosité et Contraste restent actifs.',
    },
    modeInstructions: {
      select: {
        select:
          'Cliquez sur une trajectoire pour la sélectionner ; faites glisser ses points pour les déplacer',
        vertices:
          'Maj+clic sur la trajectoire sélectionnée ajoute un point ; clic droit sur un point le supprime',
      },
      draw: {
        start: 'Cliquez pour placer le premier point',
        extend:
          'Ou cliquez sur une extrémité de la trajectoire sélectionnée pour la prolonger à partir de là',
        next: 'Cliquez pour ajouter des points',
        finish: 'Double-clic ou Entrée termine ; Échap annule',
      },
      split: {
        select: '1. Cliquez sur une trajectoire pour la sélectionner',
        first: '2. Cliquez là où la ligne de coupe commence',
        second:
          '3. Cliquez là où elle se termine : la trajectoire est coupée là où la ligne la traverse',
        cancel: 'Échap revient d’une étape',
      },
      merge: {
        first: '1. Cliquez sur un point d’une trajectoire',
        second:
          '2. Cliquez sur un point de l’autre : la plus précoce est gardée jusqu’à son point, la plus tardive à partir du sien',
        cancel: 'Échap annule',
      },
      delete: {
        click: 'Cliquez sur une trajectoire pour la supprimer',
        undo: 'Ctrl+Z la rétablit',
      },
    },
    statusBar: {
      trajectories: 'Trajectoires :',
      points: 'Points :',
      selected: 'Sélectionnée :',
      hidden: 'Trajectoires masquées',
    },
    header: {
      backToProject: 'Retour au projet',
      videoEditor: 'Éditeur vidéo',
      previousTrack: 'Microtubule précédent',
      nextTrack: 'Microtubule suivant',
      previous: 'Précédent',
      next: 'Suivant',
      position: 'Microtubule {{current}} sur {{total}}',
      goToTrack: 'Aller au microtubule (1–{{total}})',
      saved: 'Enregistré',
      unsaved: 'Modifications non enregistrées',
      saving: 'Enregistrement…',
      readOnly: 'Lecture seule : polyligne non suivie',
      save: 'Enregistrer',
      undo: 'Annuler',
      redo: 'Rétablir',
      revert: 'Revenir à l’automatique',
      revertTitle: 'Revenir à la détection automatique ?',
      revertBody:
        'Cela supprime les trajectoires enregistrées de ce microtubule sur ce canal pour tous les membres du projet, et abandonne ici les modifications non enregistrées. Le kymographe revient à la détection automatique.',
      redetect: 'Redétecter',
      redetectTitle:
        'Remplacer les trajectoires par une nouvelle détection automatique ?',
      redetectBody:
        'Toutes les trajectoires de ce kymographe sont remplacées. Vous pouvez annuler avec Ctrl+Z.',
      redetecting: 'Détection en cours…',
      detection: 'Détection',
      minIntensityRedetect: 'S’applique lorsque vous redétectez.',
      tools: 'Outils de trajectoire',
      downloadMatrix: 'CSV des intensités',
      downloadTracksMeasuring:
        'Disponible une fois les trajectoires mesurées à nouveau',
    },
    page: {
      loading: 'Chargement des microtubules…',
      loadFailed: 'Impossible de charger les microtubules de cette vidéo.',
      channelCoverage:
        'Ce canal n’a pas d’image sur certaines trames de la vidéo ; il n’y a donc pas de kymographe pour lui.',
      trackGone:
        'Ce microtubule n’est plus dans la vidéo (elle a été suivie à nouveau).',
      saved: 'Trajectoires enregistrées',
      saveFailed:
        'L’enregistrement a échoué. Vos modifications sont toujours là.',
      transientBanner:
        'Cette polyligne n’est pas suivie d’une image à l’autre. Vous pouvez voir son kymographe, mais ses trajectoires ne peuvent pas être enregistrées.',
      pointsDropped:
        'Les points situés sur des images supprimées ont été retirés des trajectoires (nombre d’images : {{count}}).',
    },
    review: {
      banner:
        'Images modifiées depuis l’enregistrement de ces trajectoires : {{count}}. Vérifiez-les, puis cliquez sur Accepter. L’enregistrement les marque aussi comme vérifiées.',
      accept: 'Accepter',
      acceptDisabled: 'Enregistrez ou annulez d’abord vos modifications',
      acceptWaitsForImage:
        'Attendez que l’image du kymographe soit mise à jour',
      accepted: 'Marqué comme vérifié',
    },
    refusal: {
      min_vertices: 'Une trajectoire doit comporter au moins 2 points.',
      not_increasing: 'Chaque point doit être postérieur au précédent.',
      not_earlier:
        'Pour prolonger le début d’une trajectoire, chaque point doit être antérieur au précédent.',
      duplicate_row: 'Il y a déjà un point sur cette image.',
      outside_span:
        'Cliquez avec Maj entre deux points de la trajectoire sélectionnée.',
      too_many_points:
        'Cette trajectoire a déjà le nombre maximal de points ({{max}}).',
      too_many_trajectories:
        'Ce kymographe a déjà le nombre maximal de trajectoires ({{max}}).',
      same_time_index: 'Impossible de relier deux points de la même image.',
      endpoint: 'Impossible de couper une trajectoire à son extrémité.',
      no_crossing:
        'La ligne ne traverse pas la trajectoire sélectionnée. Cliquez sur deux points de part et d’autre de celle-ci.',
      not_found: 'Cette trajectoire n’existe plus.',
      piece_dropped: 'Un morceau de moins de 2 points a été supprimé.',
    },
  },
  segmenter: {
    dashboard: {
      title: 'Segmenteur',
      subtitle:
        'Jeux de données d’annotation de polygones à faible nombre d’exemples et auto-entraînés',
      newDataset: 'Nouveau jeu de données',
      noDatasets: 'Aucun jeu de données pour le moment.',
      createFirst: 'Créer votre premier jeu de données',
      deleteDataset: 'Supprimer le jeu de données',
      imageCount: '{{count}} image(s)',
      createDialogTitle: 'Nouveau jeu de données',
      createDialogDescription:
        'Les jeux de données regroupent des images non étiquetées que vous annoterez avec vos propres classes.',
      nameLabel: 'Nom du jeu de données',
      namePlaceholder: 'ex. Noyaux — série 1',
      creating: 'Création…',
      create: 'Créer',
      deleteConfirmTitle: 'Supprimer le jeu de données ?',
      deleteConfirmDescription:
        'Cette action supprime définitivement « {{name}} », ainsi que toutes ses images, classes et annotations. Cette action est irréversible.',
      cancel: 'Annuler',
      deleting: 'Suppression…',
      delete: 'Supprimer',
      loadFailed: 'Impossible de charger les jeux de données',
      created: 'Jeu de données créé',
      createFailed: 'Impossible de créer le jeu de données',
      deleted: 'Jeu de données supprimé',
      deleteFailed: 'Impossible de supprimer le jeu de données',
    },
    datasetDetail: {
      backLabel: 'Retour aux jeux de données',
      loading: 'Chargement…',
      imageCount: '{{count}} image(s)',
      noImages:
        'Aucune image pour le moment. Déposez-en ci-dessus pour commencer.',
      annotated: 'Annoté',
      deleteImage: 'Supprimer l’image',
      deleteConfirmTitle: 'Supprimer l’image ?',
      deleteConfirmDescription:
        'Cette action supprime définitivement « {{name}} » et son annotation. Cette action est irréversible.',
      cancel: 'Annuler',
      deleting: 'Suppression…',
      delete: 'Supprimer',
      loadFailed: 'Impossible de charger le jeu de données',
      deleteFailed: 'Impossible de supprimer l’image',
    },
    upload: {
      skippedVideo:
        '{{count}} fichier(s) ignoré(s) — le segmenteur n’accepte que des images statiques',
      success: '{{count}} image(s) téléversée(s)',
      partialFail:
        '{{uploaded}} téléversée(s), {{failed}} échouée(s) — vérifiez le format et la taille',
      failed: 'Échec du téléversement',
    },
    classes: {
      panelTitle: 'Classes',
      newClass: 'Nouvelle classe',
      loading: 'Chargement des classes…',
      empty:
        'Aucune classe pour le moment. Créez-en une pour commencer à annoter.',
      renameLabel: 'Renommer la classe',
      deleteLabel: 'Supprimer la classe',
      unclassified: 'Non classé',
      unknown: 'Classe inconnue',
      activeClass: 'Classe active',
      pickerEmpty:
        'Aucune classe pour le moment — créez-en une avant de dessiner.',
      dialogTitleCreate: 'Nouvelle classe',
      dialogTitleRename: 'Renommer la classe',
      dialogDescription:
        'Donnez à la classe un nom et une couleur qui serviront à dessiner ses polygones.',
      nameLabel: 'Nom de la classe',
      namePlaceholder: 'ex. Noyau',
      colorLabel: 'Couleur',
      cancel: 'Annuler',
      create: 'Créer',
      save: 'Enregistrer',
      loadFailed: 'Impossible de charger les classes',
      createFailed: 'Impossible de créer la classe',
      nameClash: 'Une classe portant ce nom existe déjà',
      renameFailed: 'Impossible de renommer la classe',
      deleteFailed: 'Impossible de supprimer la classe',
    },
    editor: {
      missingRouteParams:
        'Identifiant du jeu de données ou de l’image manquant dans l’URL.',
      back: 'Retour',
      selectMode: 'Sélectionner',
      drawPolygon: 'Dessiner un polygone',
      editVertices: 'Modifier les sommets',
      deletePolygon: 'Supprimer le polygone',
      undo: 'Annuler',
      redo: 'Rétablir',
      zoomOut: 'Zoom arrière',
      zoomIn: 'Zoom avant',
      resetView: 'Réinitialiser la vue',
      save: 'Enregistrer',
      saveUnsaved: 'Enregistrer*',
      saved: 'Annotation enregistrée',
      saveFailed: 'Impossible d’enregistrer l’annotation',
      loadFailed: 'Impossible de charger l’annotation',
      saveDisabledLoadError:
        'L’enregistrement est désactivé tant que l’annotation de cette image n’a pas été chargée avec succès, afin d’éviter d’écraser votre travail enregistré par une annotation vide.',
      retry: 'Réessayer',
      imageLoadFailed: 'Impossible de charger l’image',
      imageAlt: 'Image à annoter',
      minVertices: 'Un polygone doit comporter au moins 3 points',
    },
    polygonList: {
      title: 'Polygones ({{count}})',
      empty:
        'Aucun polygone pour le moment. Passez en mode « Dessiner un polygone » et cliquez sur l’image.',
      instance: 'Instance {{id}}',
      points: '{{count}} points',
      changeClass: 'Changer de classe',
      delete: 'Supprimer le polygone',
    },
  },
  kymographProject: {
    view: { label: 'Afficher', frames: 'Images', kymographs: 'Kymographes' },
    channel: 'Canal',
    loading: 'Chargement des kymographes…',
    section: {
      frames: 'Images : {{count}}',
      microtubules: 'Microtubules : {{count}}',
      microtubulesUnknown: 'Microtubules : –',
      edited: 'Modifiés : {{count}}',
      needsReview: 'À vérifier : {{count}}',
      channelMissing:
        'Cette vidéo n’a pas de canal {{channel}} ; affichage de {{fallback}}.',
      empty: 'Cette vidéo n’a aucun microtubule suivi.',
      loadFailed: 'Impossible de charger les microtubules de cette vidéo.',
      retry: 'Réessayer',
      showMore: 'Afficher plus ({{count}})',
    },
    card: {
      open: 'Ouvrir {{label}} dans l’éditeur de kymographes',
      pending: 'Génération…',
      unavailable: 'Aucun aperçu',
      edited: 'Modifié',
      needsReview: 'À vérifier',
    },
  },
  videoTracking: {
    panelTitle: 'Suivi d’une image à l’autre',
    state: {
      pending: 'En attente',
      running: 'En cours',
      failed: 'Échec',
    },
    exportsWait:
      'Un export de ces vidéos attend la fin de leur suivi, afin d’inclure les trackId (et les vitesses de croissance des microtubules).',
    failedHint:
      'Une vidéo dont le suivi a échoué n’a pas de trackId (ni de vitesses de croissance des microtubules). Segmenter à nouveau l’une de ses images relance le suivi.',
    doneToast: 'Le suivi de {{name}} est terminé',
    failedToast: 'Le suivi de {{name}} a échoué : la vidéo n’a pas de trackId',
    exportWaitStatus: 'En attente de la fin du suivi de {{videos}}…',
    exportNoticeRunning:
      'Le suivi de {{videos}} n’est pas encore terminé. L’export l’attend, afin d’inclure les trackId (et les vitesses de croissance des microtubules).',
    exportNoticeFailed:
      'Le suivi de {{videos}} a échoué : ces vidéos sont exportées sans trackId (ni vitesses de croissance des microtubules).',
    exportFailedToast:
      'Exporté sans trackId, car leur suivi a échoué : {{videos}}',
  },
  admin: {
    navLabel: 'Administration',
    usersTitle: 'Utilisateurs inscrits',
    usersDescription:
      "Choisissez un utilisateur pour vous connecter à sa place, à des fins de débogage et d'assistance. Chaque session est consignée dans le journal d'audit.",
    searchPlaceholder: "Rechercher par e-mail ou nom d'utilisateur",
    columnUsername: "Nom d'utilisateur",
    columnProjects: 'Projets',
    columnRegistered: 'Inscription',
    badgeAdmin: 'Administrateur',
    logInAs: 'Se connecter en tant que',
    cannotImpersonateSelf: "C'est votre propre compte.",
    cannotImpersonateAdmin:
      "Impossible de se connecter en tant qu'un autre administrateur.",
    impersonateFailed:
      'Impossible de se connecter en tant que cet utilisateur.',
    loadUsersFailed: "La liste des utilisateurs n'a pas pu être chargée.",
    moduleToggleFailed: "L'accès au module n'a pas pu être modifié.",
    noUsersFound: 'Aucun utilisateur ne correspond à cette recherche.',
    pageOf: 'Page {{page}} sur {{total}}',
    nextPage: 'Suivant',
    notAuthorizedTitle: 'Accès administrateur requis',
    notAuthorizedDescription:
      'Cette page est réservée aux administrateurs de la plateforme.',
    impersonationBannerTitle: "Session d'assistance.",
    impersonationBannerViewing: 'Vous consultez le compte de',
    impersonationBannerSignedInAs: '— vous êtes connecté en tant que',
    returnToUserList: 'Revenir à la liste des utilisateurs',
    stopImpersonationFailed:
      "La session d'assistance n'a pas pu être terminée.",
  },
};

export default {
  common: {
    appName: 'SpheroSeg',
    loading: 'Loading...',
    save: 'Save',
    cancel: 'Cancel',
    cancelling: 'Cancelling...',
    deleting: 'Deleting...',
    apply: 'Apply',
    dismiss: 'Dismiss',
    delete: 'Delete',
    edit: 'Edit',
    actions: 'Actions',
    show: 'Show',
    hide: 'Hide',
    create: 'Create',
    search: 'Search',
    error: 'Error',
    success: 'Success',
    back: 'Back',
    signIn: 'Sign In',
    signUp: 'Sign Up',
    signOut: 'Sign Out',
    settings: 'Settings',
    profile: 'Profile',
    dashboard: 'Dashboard',
    project: 'Project',
    projects: 'Projects',
    polygon: 'Polygon',
    newProject: 'New Project',
    upload: 'Upload',
    uploadImages: 'Upload Images',
    recentAnalyses: 'Recent Analyses',
    noProjects: 'No Projects Found',
    noImages: 'No Images Found',
    createYourFirst: 'Create your first project to get started',
    tryAgain: 'Try Again',
    email: 'Email',
    password: 'Password',
    name: 'Name',
    description: 'Description',
    date: 'Date',
    status: 'Status',
    images: 'Images',
    image: 'Image',
    projectName: 'Project Name',
    projectDescription: 'Project Description',
    theme: 'Theme',
    language: 'Language',
    light: 'Light',
    dark: 'Dark',
    system: 'System',
    account: 'Account',
    notifications: 'Notifications',
    passwordConfirm: 'Confirm Password',
    manageAccount: 'Manage your account',
    getStarted: 'Get Started',
    learnMore: 'Learn More',
    documentation: 'Documentation',
    changePassword: 'Change Password',
    deleteAccount: 'Delete Account',
    termsOfService: 'Terms of Service',
    privacyPolicy: 'Privacy Policy',
    createAccount: 'Create Account',
    signInToAccount: 'Sign in to your account',
    sort: 'Sort',
    no_preview: 'No preview',
    // Navigation and UI
    openMenu: 'Open menu',
    logOut: 'Log out',
    // Error pages
    pageNotFound: 'Oops! Page not found',
    returnToHome: 'Return to Home',
    // Navigation
    next: 'Next',
    copy: 'Copy',
    close: 'Close',
    noImage: 'No Image',
    untitledImage: 'Untitled Image',
    rename: 'Rename',
    redirectingToDashboard: 'Redirecting to dashboard...',

    // Retry mechanism
    retry: 'Retry',
    retrying: 'Retrying...',
    retryAttempt: 'Retry attempt {{attempt}} of {{max}}',
    retryingIn: 'Retrying in {{seconds}} seconds...',
    nextRetryIn: 'Next retry in {{seconds}}s',
    operationFailed: 'Operation failed',
    unexpectedError: 'An unexpected error occurred',
    failedToLoad: 'Failed to load',
    loadingFailed: 'Loading failed. Please try again.',
    networkError: 'Network error. Please check your connection.',
    refreshPage: 'Refresh Page',
    tryAgainLater: 'Please try again later',
  },

  landing: {
    hero: {
      eyebrow:
        'Biomedical image segmentation · ÚTIA, Czech Academy of Sciences',
      title: 'Segmentation for every specimen you image.',
      subtitle:
        'Spheroids and their disintegration, scratch-assay wounds, sperm morphology, microtubule filaments, microcapsules, neurons and their processes — a trained model for each, one editor for all of them, and exports that ImageJ, COCO and YOLO already understand.',
      getStarted: 'Get started',
      learnMore: 'See what it handles',
      backupNoticeTitle: 'Keep your own copy of your images.',
      backupNotice:
        'Uploaded image files are not backed up. Your account, projects and segmentation results are backed up daily.',
    },
    specimens: {
      trayLabel: 'Pick a specimen',
      spheroid: {
        label: 'Spheroid',
        detail:
          'Bright-field, 2048 × 2048. One tumour spheroid, outlined in red by HRNet — the same contour the editor hands you to correct.',
        alt: 'Bright-field micrograph of a single tumour spheroid with its segmentation contour drawn around it in red.',
      },
      disintegration: {
        label: 'Disintegrating spheroid',
        detail:
          'Bright-field, 2048 × 2048, 48 hours into a disintegration assay. The dense core is green; every cell that has broken away from it is red. The outside-core fraction and the Disintegration Index are computed from exactly this split.',
        alt: 'Bright-field micrograph of a spheroid breaking apart, its dense core outlined in green and each detached cell outlined in red.',
      },
      wound: {
        label: 'Scratch-assay wound',
        detail:
          'Scratch assay, 2048 × 2048. The open wound is the red boundary; the islands of cells inside it are blue and are subtracted from the wound area.',
        alt: 'Scratch-assay micrograph with the open wound outlined in red and four islands of cells inside it outlined in blue.',
      },
      sperm: {
        label: 'Sperm morphology',
        detail:
          'Bright-field, 1360 × 1024. Each cell is traced as three polylines instead of one blob — head in green, midpiece in amber, tail in cyan — so every segment can be measured on its own.',
        alt: 'Bright-field micrograph of two sperm cells, each traced by three coloured polylines: green head, amber midpiece, cyan tail.',
      },
      microtubule: {
        label: 'Microtubule filaments',
        detail:
          'IRM time-lapse, frame 30. Every filament gets its own centreline, and its colour comes from the track id — so it keeps that colour across the whole acquisition and a kymograph follows one filament rather than whatever is nearest.',
        alt: 'Interference-reflection micrograph of microtubules, each filament traced by a centreline in its own colour.',
      },
      microcapsule: {
        label: 'Microcapsules',
        detail:
          'Bright-field, 1280 × 1024. Two whole capsules are outlined in red — those are the ones that get an area, a perimeter and a compactness. The capsules the frame cuts off carry no red outline: the model flags them and the statistics leave them out.',
        alt: 'Bright-field micrograph of microcapsules, the two whole ones outlined in red and the ones cut off by the frame edge left without an outline.',
      },
      neurite: {
        label: 'Neurites & somas',
        detail:
          'Confocal fluorescence, tubulin channel — a 1400 × 1400 region of a 6657 × 6664 frame. Every neuron is split in two: the cell body in magenta, each process it puts out in cyan, so soma count and process length are measured as separate things rather than as one blob.',
        alt: 'Confocal fluorescence micrograph of cultured neurons, each cell body outlined in magenta and the processes radiating from it outlined in cyan.',
      },
    },
    about: {
      badge: 'Who builds it',
      title: 'Where the platform comes from',
      developedByIntro: 'Our platform was developed by Ing.',
      developerName: 'Michal Průšek',
      developedByRest:
        ', a PhD student at the Faculty of Nuclear Sciences and Physical Engineering (FJFI) at Czech Technical University in Prague and a researcher at the Institute of Information Theory and Automation of the Czech Academy of Sciences (ÚTIA), under the supervision of Ing. Adam Novozámský, Ph.D., and Prof. Ing. Filip Šroubek, Ph.D., DSc.',
      description2:
        'This project is a collaboration with the group of Ing. Silvie Rimpelová, Ph.D. from the Institute of Biochemistry and Microbiology at UCT Prague (VŠCHT Praha).',
      description3:
        'It began with tumour spheroids and grew with the experiments our collaborators brought us: disintegration assays, scratch-assay wounds, sperm morphology, microtubule time-lapses, microcapsules and cultured neurons. Each specimen type has its own trained model, its own metrics and its own export — behind one editor.',
      contactText: 'For inquiries, please contact us at',
      supportText:
        'If you would like to support the project financially, please write to me at',
    },
    citation: {
      badge: 'Citation',
      title: 'How to cite SpheroSeg',
      intro:
        'If SpheroSeg contributed to your research, please cite it. The reference depends on the module you used, so choose it below:',
      copyBibtex: 'Copy BibTeX',
      copied: 'BibTeX copied to the clipboard',
      copyFailed: 'Could not copy. Select the text and copy it by hand.',
      modulesLabel: 'Module',
      otherModule: 'Other module / SpheroSeg as a whole',
      notes: {
        dinov3:
          'These weights are a derivative of DINOv3 and are distributed under the DINOv3 License: if you publish results obtained with them, acknowledge the use of DINOv3.',
      },
    },
    acknowledgments: {
      badge: 'Acknowledgments',
      title: 'Special Thanks',
      lukasIntro: 'We thank',
      lukasName: 'Lukáš Veškrna',
      lukasContribution:
        'for contributing the complete wound-healing segmentation module to this platform.',
      visitPage: 'Visit page',
      // Heading only: the e-INFRA CZ formula itself is shown in English
      // in every locale (src/lib/einfraAcknowledgement.ts).
      computeLabel: 'Computational resources',
    },
    cta: {
      title: 'Bring your own images.',
      subtitle:
        'Create a project, choose the specimen type and upload a stack. The model runs on GPU and the result opens straight in the editor, ready to correct.',
      cardDescription: 'Sign-up is open — no invitation needed',
      createAccount: 'Create your account',
    },
    features: {
      badge: 'What it does',
      title: 'One editor, whatever is on the slide',
      subtitle:
        'Each specimen type gets its own model and its own metrics. Everything after that — editing, tracking, export — is the same workflow.',
      cards: {
        models: {
          title: 'A model per specimen type',
          description:
            'Choose the specimen type when you create the project and only the models that fit it are offered. Spheroids alone have five, from a 200 ms U-Net to a Mamba bottleneck for images from an unfamiliar microscope.',
        },
        stacks: {
          title: 'Time-lapses and stacks, not just stills',
          description:
            'MP4, AVI, MOV, MKV and WebM, multi-page TIFF and Nikon ND2 upload as a single item and expand into frames. Multi-channel acquisitions keep their channels, and you choose which one the model reads.',
        },
        tracking: {
          title: 'Identity that survives the frame slider',
          description:
            'Microtubules are matched from frame to frame by curve geometry, so a filament keeps its id and its colour across the whole acquisition — and a kymograph measures that filament, not whatever was nearest.',
        },
        corrections: {
          title: 'Correct anything by hand',
          description:
            'Drag vertices, slice a merged object in two, add points along a contour, join two polylines, relabel a class. Edits are saved with the image, not held in the browser.',
        },
        measurements: {
          title: 'Numbers, in files other tools open',
          description:
            'Area, perimeter, Feret diameter, polyline length and per-channel intensity, exported as XLSX alongside COCO, YOLO, ImageJ ROI sets and CVAT annotations.',
        },
        batch: {
          title: 'Sized for a whole experiment',
          description:
            'Batches of up to 10 000 images run on GPU, and the queue deprioritises whoever it just served, so one 600-frame time-lapse cannot hold up everyone else.',
        },
      },
    },
  },

  dashboard: {
    manageProjects: 'Manage your research projects and analyses',
    projectGallery: 'Project Gallery',
    projectGalleryDescription:
      'Browse and manage all your segmentation projects',
    statsOverview: 'Statistics Overview',
    totalProjects: 'Total Projects',
    activeProjects: 'Active Projects',
    totalImages: 'Total Images',
    totalAnalyses: 'Total Analyses',
    lastUpdated: 'Last Updated',
    noProjectsDescription:
      "You haven't created any projects yet. Create your first project to get started.",
    noImagesDescription: 'Upload some images to get started',
    searchProjectsPlaceholder: 'Search projects and folders…',
    searchResults: 'Found {{count}} for “{{query}}” in all folders',
    searchNoResults: 'Nothing matches this name in any folder.',
    clearSearch: 'Clear search',
    searchImagesPlaceholder: 'Search images by name...',
    sortBy: 'Sort by',
    name: 'Name',
    lastChange: 'Last Change',
    status: 'Status',
    // Stats overview
    stats: {
      totalProjects: 'Total Projects',
      totalProjectsDesc: 'Active studies',
      processedImages: 'Processed Images',
      processedImagesDesc: 'Successfully segmented',
      uploadedToday: 'Uploaded Today',
      uploadedTodayDesc: 'Microscopy images',
      storageUsed: 'Storage Used',
      totalSpaceUsed: 'Total space used',
      averagePerImage: '~{{size}} MB per image',
      loadFailed:
        'Statistics could not be loaded. Reload the page to try again.',
    },
    completed: 'Completed',
    processing: 'Processing',
    pending: 'Pending',
    failed: 'Failed',
    storageUsed: 'Storage Used',
  },
  projects: {
    createProject: 'Create New Project',
    createProjectDesc:
      'Add a new project to organize your microscopy images and analyses.',
    projectType: 'Project Type',
    selectProjectType: 'Select a project type…',
    renameProject: 'Rename project',
    projectRenamed: 'Project renamed',
    projectRenameFailed: 'Could not rename the project',
    projectTypeUpdated: 'Project type updated',
    failedToUpdateProject: 'Failed to update project',
    changeProjectType: 'Change project type',
    pixelSize: 'Pixel size (µm/px)',
    pixelSizeUnset: 'not set',
    pixelSizeHint:
      'Frames between 0.64 and 2.56 µm/px are resampled to the 1.28 µm/px the spheroid-disintegration model was validated at; others are segmented as uploaded, and 2048 × 2048 frames at 1.28 µm/px need nothing. Applies to new segmentations.',
    pixelSizeHintFilopodia:
      'MEDUSA resamples every frame to 0.0968 µm/px, the scale it was trained on. A movie whose TIFF records its pixel size uses that per frame; this value is the fallback. Frames without a pixel size are not segmented.',
    pixelSizeInvalid:
      'Enter a pixel size between {{min}} and {{max}} µm/px, or leave the field empty.',
    pixelSizeUpdated: 'Pixel size saved; it applies to new segmentations',
    pixelSizeUpdateFailed: 'Could not save the pixel size',
    typeChangeSegmentationsWarning:
      '{{count}} existing segmentation(s) may no longer match the new "{{type}}" export format. Re-segment to refresh metrics.',
    verified: 'Verified',
    toggleVerified: 'Toggle verified',
    projectVerified: 'Project marked as verified',
    projectUnverified: 'Project verification removed',
    failedToUpdateVerified: 'Failed to update verification status',
    types: {
      spheroid: 'Spheroids (standard)',
      spheroid_invasive: 'Disintegrated spheroids',
      wound: 'Wound healing',
      sperm: 'Sperm',
      microtubules: 'Microtubules',
      microcapsule: 'Microcapsules',
      neurite: 'Neurites & somas',
      filopodia: 'MEDUSA',
    },
    projectNamePlaceholder: 'e.g., HeLa cells, plate 3',
    projectDescPlaceholder: 'e.g., Drug-resistance screen, 48 h time course',
    creatingProject: 'Creating...',
    duplicateProject: 'Duplicate',
    shareProject: 'Share',
    deleteProject: 'Delete',
    openProject: 'Open Project',
    confirmDelete: 'Are you sure you want to delete this project?',
    projectCreated: 'Project created successfully',
    projectDeleted: 'Project deleted successfully',
    viewProject: 'View Project',
    projectImages: 'Project Images',
    noProjects: 'No projects found',
    projectSelection: 'Project Selection',
    selectProjectHeader: 'Select Project',
    selectProject: 'Select a project',
    imageDeleted: 'Image deleted successfully',
    deleteImageError: 'Failed to delete image',
    deleteImageFailed: 'Image deletion failed',
    imagesQueuedForSegmentation: '{{count}} images added to segmentation queue',
    imageQueuedForResegmentation: 'Image added to queue for re-segmentation',
    errorAddingToQueue: 'Error adding images to queue',
    imageAlreadyProcessing: 'Image is already being processed',
    processImageFailed: 'Failed to process image',
    selected: '{{count}} selected',
    deleteSelected: 'Delete Selected',
    segmentationCompleted: 'Segmentation completed for image',
    segmentationFailed: 'Segmentation failed',
    segmentationStarted: 'Segmentation has started',
    segmentationCompleteWithCount:
      'Segmentation complete! Found {{count}} objects',
    // Project management errors and messages
    failedToLoadProjects: 'Failed to load projects',
    projectNameRequired: 'Please enter a project name',
    mustBeLoggedIn: 'You must be logged in to create a project',
    failedToCreateProject: 'Failed to create project',
    serverResponseInvalid: 'Server response was invalid',
    projectCreatedDesc: '"{{name}}" is ready for images',
    descriptionOptional: 'Description (Optional)',
    noDescriptionProvided: 'No description provided',
    deleteDialog: {
      title: 'Confirm Deletion',
      description:
        'Are you sure you want to delete {{count}} selected images? This action cannot be undone.',
    },
    deleteProjectDialog: {
      title: 'Delete project?',
      description:
        'Delete "{{name}}" with all its images and segmentations? This cannot be undone.',
    },
    deleteImageDialog: {
      title: 'Delete image?',
      description:
        'Delete "{{name}}" and its segmentation? This cannot be undone.',
      videoTitle: 'Delete video?',
      videoDescription:
        'Delete the video "{{name}}" with all its frames and their segmentations? This cannot be undone.',
    },
  },
  errors: {
    noProjectOrUser:
      'No project or user selected. Please select a project from the list.',
    unknown: 'An unexpected error occurred. Please try again.',
    network:
      'Cannot connect to server. Check your internet connection and try again.',
    unauthorized: 'Your session has expired. Please sign in again.',
    forbidden:
      'You do not have permission for this action. Contact an administrator if you believe this is an error.',
    notFound:
      'The requested content was not found. It may have been deleted or moved.',
    conflict:
      'This email is already registered. Try signing in or use a different email.',
    invalidCredentials:
      'Invalid email or password. Please check your credentials.',
    validation:
      'The information provided is incorrect. Please check the form and correct any errors.',
    general: 'Something went wrong. Please try again in a moment.',
    server: 'The server is currently unavailable. Please try again later.',
    timeout: 'The request took too long. Check your connection and try again.',
    sessionExpired:
      'Your session has expired. Please sign in again to continue.',
    tooManyRequests: 'Too many requests. Please wait a moment and try again.',
    serverUnavailable:
      'Service temporarily unavailable. Please try again in a few minutes.',
    clientError: 'Request error. Please check your input and try again.',
    emailAlreadyExists:
      'This email is already registered. Try signing in or use a different email.',
    validationErrors: {
      projectNameRequired: 'Please enter a project name',
      projectTypeRequired: 'Choose a project type',
      loginRequired: 'You must be logged in to create a project',
      emailRequired: 'Email is required',
      passwordRequired: 'Password is required',
      invalidEmail: 'Please enter a valid email address',
      passwordTooShort: 'Password must be at least 6 characters',
      passwordsDoNotMatch: 'Passwords do not match',
      confirmationRequired: 'Please confirm your action',
      fieldRequired: 'This field is required',
    },
    operations: {
      loadProject:
        'Could not load the project. Check your connection and try again.',
      saveProject: 'Could not save project changes. Please try again.',
      uploadImage: 'Could not upload image. Check the file format and size.',
      deleteImage:
        'Cannot delete image. Try refreshing the page and repeating the action.',
      processImage:
        'Image processing failed. Try a different image or contact support.',
      segmentation:
        'Segmentation failed. Try using a different model or adjusting settings.',
      export: 'Data export failed. Check that data is available.',
      login: 'Sign in failed. Check your email and password.',
      logout: 'Sign out failed. Try closing your browser.',
      register: 'Registration failed. This email may already be in use.',
      updateProfile:
        'Could not update profile. Check the information provided.',
      changePassword: 'Could not change password. Check your current password.',
      deleteAccount:
        'Could not delete account. Contact support for assistance.',
      resetPassword: 'Password reset failed. Check the email address provided.',
      updateConsent: 'Could not update consent preferences. Please try again.',
      unshareProject: 'Failed to remove project from shared projects',
      deleteProject: 'Failed to delete project',
    },
    contexts: {
      dashboard: 'Dashboard error',
      project: 'Project error',
      image: 'Image error',
      segmentation: 'Segmentation error',
      export: 'Export error',
      auth: 'Authentication error',
      profile: 'Profile error',
      settings: 'Settings error',
    },
    deleteImages: 'Failed to delete selected images',
    deleteAnnotations: 'Failed to delete annotations',
  },
  images: {
    uploadImages: 'Upload Images or Videos',
    dragDrop: 'Drag & drop images or videos here',
    clickToSelect: 'or click to select files',
    acceptedFormats:
      'Images: JPEG, PNG, TIFF, BMP (max 20 MB) — Videos: MP4, AVI, MOV, MKV, WebM, ND2, multi-page TIFF (max 100 GB)',
    uploadProgress: 'Upload Progress',
    readyToUpload: 'Ready to Upload',
    uploadingTo: 'Select a project first',
    currentProject: 'current project',
    autoSegment: 'Auto-segment images after upload',
    uploadCompleted: 'Upload Completed',
    uploadFailed: 'Upload Failed',
    imagesUploaded: 'Images uploaded successfully',
    imagesFailed: 'Failed to upload images',
    viewAnalyses: 'View Analyses',
    noAnalysesYet: 'No analyses yet',
    runAnalysis: 'Run Analysis',
    viewResults: 'View Results',
    dropImagesHere: 'Drop the files here...',
    selectProjectFirst: 'Please select a project first',
    registerChannels: {
      promptTitle: 'Register channels?',
      help: 'Correct small shifts between channels at upload by aligning each to the first (translation only).',
      confirm: 'Register & upload',
      decline: 'Upload without registering',
      confirmNext: 'Register',
      declineNext: 'Do not register',
    },
    flatField: {
      promptTitle: 'Correct uneven illumination?',
      help: 'TIRF light is stronger in the middle of the field than at its edges, so the same microtubule looks brighter in the centre. If you say yes, the pictures themselves are corrected at upload: the editor, the segmentation, the kymographs and the exported intensities all use the corrected frames. This cannot be switched off later; the original data are kept as recorded. The correction needs an image of a fluorescent solution taken with the same objective, laser, TIRF angle and magnification, on the same part of the camera chip as the video, or on a larger one if both files are .nd2. The movie cannot be its own reference: a raw TIRF frame is mostly camera offset, so it looks flat even when the illumination is not.',
      decline: 'No, upload as recorded',
      confirm: 'Yes, correct the images',
      upload: 'Correct & upload',
      pick: 'Choose reference files',
      pickHint:
        'One .nd2 or .tif of fluorescent solution per fluorescent channel, matched by laser line (e.g. 488) or wavelength. A single-channel .tif names its line in the file name (InSol 488.tif). IRM is never corrected.',
      remove: 'Remove {{name}}',
      needReference:
        'Choose a reference file, or go back and upload without the correction.',
      stillImages:
        'Only videos and stacks (.nd2, multi-page .tif) are corrected; still images are uploaded as they are.',
      tooLarge: '{{name}} is over 1 GB; a solution reference is a few frames.',
      tooMany: 'At most {{max}} reference files.',
      wrongType: '{{name}}: a reference must be an .nd2 or .tif file.',
      applied:
        '{{file}}: the images of {{channels}} were corrected for uneven illumination.',
      notApplied:
        '{{file}}: the images of {{channel}} were not corrected for uneven illumination and stay as recorded, {{reason}}.',
      nothingToCorrect:
        '{{file}}: nothing was corrected for uneven illumination, there is no fluorescent video channel in it.',
      reason: {
        noReference:
          'no reference file matches it (give its channel, or a single-channel file, a name with the laser line, e.g. 488)',
        ambiguous:
          'more than one reference matches it: upload a single solution image of its laser line',
        unreadable: 'the reference file could not be read',
        sizeMismatch: 'the reference has a different frame size',
        otherSetup:
          'the reference was recorded with another camera, camera mode or magnification, or on a part of the chip that does not cover the video',
        unsupportedData: 'its frames are not raw camera counts',
        noPlanes: 'no frame to estimate the camera offset from',
        weakReference:
          'the reference is too dim against the background of the video for a reliable profile',
        badFit:
          'the reference shows no clear illumination profile (is it an image of the sample instead of the solution?)',
        otherLine: 'the reference is of another laser line',
        irmChannel: 'its file records it on the IRM light path',
        lineConflict:
          'a channel name and the laser line its file stores disagree',
        notSmooth: 'the reference is not smooth (a bubble, an edge or debris)',
        saturated: 'the reference is saturated (overexposed)',
        offsetMismatch:
          'the reference was recorded with another camera setting',
        other: 'the correction could not be done',
      },
      timeApart:
        '{{file}}: the reference for {{channel}} was recorded {{hours}} h apart from the video. If the microscope was realigned in between, record a new one.',
      otherAngle:
        '{{file}}: the reference for {{channel}} was recorded at another TIRF angle (reference {{reference}}, video {{video}}), so the light may fall differently on it. For a reliable correction, record the solution at the angle of the video.',
      levelUncertain:
        '{{file}}: {{channel}} was corrected, but the video has little dark background to tell its light level from, so dim places may be off by several counts.',
    },
    projectRequired: 'You must select a project before you can upload images',
    pending: 'Pending',
    uploading: 'Uploading',
    processing: 'Processing',
    complete: 'Complete',
    error: 'Error',
    imageDeleted: 'Image deleted successfully',
    deleteImageFailed: 'Failed to delete image',
    deleteImageError: 'Error deleting image',
    imageAlreadyProcessing: 'Image is already being processed',
    processImageFailed: 'Failed to process image',
    upload: {
      inProgress:
        'Upload in progress. You can navigate away — check progress in the bottom-right corner.',
      uploading: 'Uploading {{success}}/{{total}} files',
      completed: '{{count}} files uploaded successfully',
      completedWithFailures: '{{success}} uploaded, {{failed}} failed',
      failed: 'Upload failed',
      cancelled: 'Upload cancelled',
      cancelButton: 'Cancel Upload',
      preparing: 'Preparing to upload {{count}} files...',
      /** Status line under the upload bar. Composed as a KEY in the
       *  upload state machine (which lives outside LanguageProvider and
       *  therefore cannot translate) and rendered here. */
      op: {
        interrupted: 'Upload interrupted by page refresh',
        uploadingFile: 'Uploading ({{index}}/{{total}})',
        processingFile: 'Processing ({{index}}/{{total}})',
        completedSummary:
          'Upload completed: {{success}} successful, {{failed}} failed',
        preparing: 'Preparing to upload {{count}} files...',
        uploadingVideo: 'Uploading video {{index}}/{{total}}',
        processingOnServer: 'Processing on server',
        uploadedWithFailures: '{{uploaded}} uploaded, {{failed}} failed',
        uploadedOk: '{{count}} files uploaded successfully',
        uploadingFiles: 'Uploading {{count}} files...',
        countUploaded: '{{count}} uploaded',
        countFailed: '{{count}} failed',
        countCancelled: '{{count}} cancelled',
        noFiles: 'no files processed',
        retryingChunk: 'Retrying chunk {{index}} (attempt {{attempt}})',
        processingChunk: 'Processing chunk {{index}} of {{total}}',
        chunksDone: 'Completed {{done}} of {{total}} chunks',
        uploadingChunk: 'Uploading chunk {{index}} of {{total}}',
        persistingOriginal: 'Persisting original',
        extractingFramesStart: 'Extracting frames',
        extractingFrames: 'Extracting frames {{current}}/{{total}}',
        extractingFramesPct: 'Extracting frames ({{percent}}%)',
        correctingDrift: 'Correcting stage drift',
        correctingDriftPosition:
          'Correcting stage drift (position {{index}}/{{total}})',
        position: 'Position {{index}}/{{total}}',
        generatingThumbnail: 'Generating thumbnail',
        flatField: 'Correcting uneven illumination',
        persistingPositions: 'Persisting positions',
        videoReady: 'Video ready',
      },
      alreadyInProgress: 'An upload is already in progress for this project',
      remaining: '~{{time}} remaining',
      project: 'Project:',
      view: 'View',
      filesProgress: '{{success}} of {{total}} files ({{percent}}%)',
      chunkProgress: 'Chunk {{current}}/{{total}}',
    },
  },
  specimens: {
    preview: {
      byModel:
        'Real frames this model segmented, with the outlines it produced.',
      byType:
        'Real frames from projects of this type, with the segmentation their model produced.',
      alt: 'Example {{type}} frame with the segmentation {{model}} produced.',
    },
  },
  settings: {
    pageTitle: 'Settings',
    profile: 'Profile',
    account: 'Account',
    manageSettings: 'Manage your account preferences',
    appearance: 'Appearance',
    api: 'API',
    apiKeys: {
      title: 'API keys',
      description:
        'API keys let scripts and other programs use SpheroSeg on your behalf through the public API. A key works only for the API: it cannot sign in to the app, change your account or manage other keys.',
      createTitle: 'Create a key',
      nameLabel: 'Name',
      namePlaceholder: 'e.g. Analysis pipeline',
      expiryLabel: 'Expires',
      expiryNever: 'Never',
      expiryDays: 'In {{days}} days',
      create: 'Create key',
      creating: 'Creating…',
      createdTitle: 'Your new API key',
      createdWarning:
        'Copy it now. Only a hash of the key is stored, so it cannot be shown again.',
      copy: 'Copy',
      copied: 'Copied to clipboard',
      copyFailed: 'Could not copy. Select the key and copy it manually.',
      done: 'I have saved it',
      listTitle: 'Your keys',
      empty: 'You have no API keys yet.',
      colName: 'Name',
      colKey: 'Key',
      colCreated: 'Created',
      colLastUsed: 'Last used',
      colExpires: 'Expires',
      neverUsed: 'Never',
      noExpiry: 'Never',
      expired: 'Expired',
      revoke: 'Revoke',
      revokeTitle: 'Revoke this key?',
      revokeDescription:
        'Anything using the key "{{name}}" will stop working immediately. This cannot be undone.',
      revoked: 'API key revoked',
      loadFailed: 'Could not load your API keys',
      createFailed: 'Could not create the API key',
      revokeFailed: 'Could not revoke the API key',
      limitReached:
        'You have reached the limit of {{max}} keys. Revoke one you no longer use.',
      impersonationForbidden:
        'API keys cannot be created or revoked while impersonating a user.',
      usageTitle: 'Using a key',
      usageDescription:
        'Send the key in the Authorization header of every request:',
    },
    themeSettings: 'Theme Settings',
    systemDefault: 'System Default',
    languageSettings: 'Language Settings',
    selectLanguage: 'Select Language',
    accountSettings: 'Account Settings',
    notificationSettings: 'Notification Settings',
    emailNotifications: 'Email Notifications',
    pushNotifications: 'Push Notifications',
    profileSettings: 'Profile Settings',
    profileUpdated: 'Profile updated successfully',
    profileUpdateFailed: 'Failed to update profile',
    saveChanges: 'Save Changes',
    savingChanges: 'Saving...',
    notifications: {
      projectUpdates: 'Project Updates',
      analysisCompleted: 'Analysis Completed',
      newFeatures: 'New Features',
      marketingEmails: 'Marketing Emails',
      billing: 'Billing Notifications',
    },
    personal: 'Personal Information',
    fullName: 'Full Name',
    organization: 'Organization',
    department: 'Department',
    publicProfile: 'Public Profile',
    bio: 'Bio',
    makeProfileVisible: 'Make my profile visible to other researchers',
    dangerZone: 'Danger Zone',
    deleteAccountWarning:
      'Once you delete your account, there is no going back. All your data will be permanently deleted.',
    currentPassword: 'Current Password',
    newPassword: 'New Password',
    confirmNewPassword: 'Confirm New Password',
    modelSelection: {
      models: {
        hrnet: {
          name: 'HRNet',
          description:
            'Fast and efficient model (~0.2s/image, 5.5 img/s throughput)',
        },
        cbam: {
          name: 'CBAM-ResUNet',
          description:
            'Precise segmentation with attention (~0.3s/image, 3.0 img/s throughput)',
        },
        unet_spherohq: {
          name: 'UNet (SpheroHQ)',
          description:
            'Best performance on SpheroHQ dataset - optimized for spheroid segmentation with balanced speed and accuracy (~0.25s/image, 10 img/s)',
        },
        spheroid_disintegration: {
          name: 'Spheroid Disintegration',
          description:
            'UNet++ with an EfficientNet-B5 encoder — 3-class segmentation (background / corona / dense core) of disintegrating spheroids; predicts the core directly, the anchor of the outside-core fraction and the Disintegration Index (~0.7s/image)',
        },
        segformer: {
          name: 'SegFormer',
          description:
            'Transformer-based model (SegFormer-B0) for bright-field spheroids — highest accuracy (93% IoU) and very fast (~13 ms/image)',
        },
        mamba_unet: {
          name: 'Mamba-UNet',
          description:
            'U-Net with a bidirectional Mamba (state-space) bottleneck — best robustness on out-of-distribution images (unknown optics, drug-treated, unusual morphologies)',
        },
        sperm: {
          name: 'Sperm Morphology',
          description:
            'Sperm morphology model with skeleton extraction for head/midpiece/tail measurement',
        },
        sperm_2part: {
          name: 'Sperm Morphology (head + tail)',
          description:
            'Two-part sperm model: measures the head and the tail, without a separate midpiece',
        },
        wound: {
          name: 'Wound Healing (Scratch Assay)',
          description:
            'U-Net with MiT-B5 (SegFormer) encoder for binary wound segmentation in scratch-assay microscopy (~32 ms on A5000, 90% IoU on external test set)',
        },
        microtubule: {
          name: 'Microtubule (ResEnc-M + curvature instancer)',
          description:
            'Instance segmentation for IRM microtubule time-lapses. An nnU-Net ResEnc-M network predicts the filament foreground, then a curvature-bounded instancer separates it into individual centerlines, resolving every crossing under a hard 0.25 rad/px bound. Trained entirely on synthetic frames — no human annotation. ~0.6–2.5 s/frame; the only model in the platform with native polyline output.',
        },
        microcapsule: {
          name: 'Microcapsule',
          description:
            'Instance segmentation for microcapsules (round objects) in bright-field microscopy. A compact U-Net distilled from Meta SAM 3 returns one clean, full-resolution boundary per capsule and separates touching capsules with a watershed; capsules cut off by the image border are excluded from the metrics (area, perimeter, compactness).',
        },
        neurite_soma: {
          name: 'Neurite / Soma (nnU-Net ResEnc-M)',
          description:
            'Two-class semantic segmentation of neurons in fluorescence microscopy — neurite (processes) and soma (cell body) — from the tubulin channel alone. nnU-Net v2 ResEnc-M, 3-fold ensemble with mirroring TTA and a clDice topology term on the neurite class. Held-out Dice 0.832 neurite / 0.915 soma.',
        },
        neurite_soma_merged: {
          name: 'Neurite / Soma – nnU-Net (merged channels)',
          description:
            'Two-class semantic segmentation of neurons — neurite and soma — for fluorescence images where the cell shows when several channels are taken together. You tick the channels before segmenting; each is normalised to its own noise and they are merged into one greyscale image, which an nnU-Net v2 ResEnc-M 4-fold ensemble segments. Held-out Dice 0.843 neurite / 0.879 soma. On dim staining it finds only part of the neurites and often no somas, so check those images in the editor.',
        },
        neurite_soma_classical: {
          name: 'Neurite / Soma – classical (merged channels)',
          description:
            'Classical, training-free segmentation of neurites and somas for fluorescence images where the cell only shows when several channels are taken together. You tick the channels before segmenting; each is normalised to its own noise and they are merged into one greyscale image. Neurites come from a Meijering ridge filter, somas from a width-and-shape test. Runs on the CPU in about a second per 1024 × 1024 frame. Faint, diffuse somas are found only some of the time — check them in the editor.',
        },
        medusa: {
          name: 'MEDUSA (filopodia)',
          description: 'Filopodia segmentation and tracking (restricted)',
        },
      },
    },
    detectHoles: 'Detect Holes',
    detectHolesDescription:
      'Enable detection of internal structures and holes within cells',
    modelSelected: 'Model selected successfully',
    modelSettingsSaved: 'Model settings saved successfully',
    modelSize: {
      small: 'Small',
      medium: 'Medium',
      large: 'Large',
    },
    modelDescription: {
      hrnet:
        'Balanced model with good speed and quality (E2E ~309ms, 4.9 img/s)',
      cbam_resunet:
        'Most precise segmentation with attention mechanisms (E2E ~482ms, 2.7 img/s)',
      unet_spherohq:
        'Fastest model after optimizations! Excellent for real-time processing (E2E ~286ms, 5.5 img/s)',
      spheroid_disintegration:
        'UNet++ / EfficientNet-B5 3-class model (background / corona / core) for disintegrating spheroids; predicts the dense core directly, the anchor of the outside-core fraction and the Disintegration Index (30.7M params)',
      segformer:
        'Transformer-based SegFormer-B0 model trained on the SpheroMix dataset. Highest spheroid accuracy in the platform (93% IoU) while being the smallest and fastest model (~13 ms/image).',
      mamba_unet:
        'U-Net with a bidirectional Mamba (state-space) bottleneck (90.75M params). Best out-of-distribution generalization in the platform (HTS-Seg IoU 0.587) — built for external labs, unknown optics, drug-treated and unusual spheroid morphologies.',
      sperm:
        'Sperm morphology model with skeleton extraction for head, midpiece, and tail measurement',
      sperm_2part:
        'Two-part sperm model (head + tail, no midpiece). Same architecture as Sperm Morphology, fine-tuned on sperm annotated as head and tail only.',
      wound:
        'U-Net + MiT-B5 (SegFormer encoder) model for wound segmentation in scratch-assay microscopy. Single binary wound region per image; ideal for healing-rate timelapses.',
      microtubule:
        'Microtubule instance segmentation for IRM microscopy. nnU-Net ResEnc-M network, curvature-bounded instancer, native polyline output with geometric cross-frame tracking.',
      microcapsule:
        'Compact U-Net (distilled from Meta SAM 3) for microcapsule instance segmentation — area, perimeter and compactness per capsule, with border-cut capsules excluded from metrics.',
      neurite_soma:
        'nnU-Net v2 ResEnc-M (2D, 3-fold ensemble) for neurite and soma segmentation in fluorescence microscopy. Reads the tubulin channel; held-out Dice 0.832 neurite / 0.915 soma. Trained on Leica confocal data at ~0.180 µm/px — validate soma counts on a different pixel size.',
      neurite_soma_merged:
        'nnU-Net v2 ResEnc-M (2D, 4-fold ensemble) for neurite and soma segmentation on fluorescence images merged from several channels: you tick the channels, each is normalised to its own background noise and they are merged into one greyscale image. Held-out Dice 0.843 neurite / 0.879 soma, on 15 expert-corrected frames from four wells at about 0.18 µm/px. On dim staining it finds only part of the neurites and often no somas, so check those images in the editor.',
      neurite_soma_classical:
        'Classical neurite and soma segmentation with no neural network and no weights (Meijering ridge filter plus shape rules; CPU only, about 1.3 s per 1024 × 1024 frame). For fluorescence images where a cell is only visible when several channels are taken together: you tick the channels, each is normalised to its own background noise and they are merged into one greyscale image. Faint, diffuse somas are found only some of the time — check them in the editor.',
      medusa: 'Filopodia segmentation and tracking (restricted)',
    },
    dataUsageTitle: 'Data Usage & Privacy',
    dataUsageDescription:
      'Control how your data is used for machine learning and research',
    allowMLTraining: {
      label: 'Allow ML Model Training',
      description:
        'Allow your data to be used for training and improving our segmentation models',
    },
    consent: {
      privacyNotice:
        'Your data privacy is important to us. These settings control how your uploaded images and segmentation data may be used to improve our ML models. You can change these preferences at any time.',
      dataUsageNote:
        'Data from users who opt out will not be included in any training pipelines.',
      algorithmImprovement: {
        label: 'Algorithm Improvement',
        description: 'Use data to enhance segmentation accuracy and speed',
      },
      featureDevelopment: {
        label: 'Feature Development',
        description: 'Help develop new features and capabilities',
      },
      lastUpdated: 'Last updated',
      savePreferences: 'Save Consent Preferences',
      savingPreferences: 'Saving...',
    },
    cancel: 'Cancel',
    deleting: 'Deleting...',
    deleteAccount: 'Delete Account',
    accountDeleted: 'Account deleted successfully',
    deleteAccountError: 'Failed to delete account',
    deleteAccountDialog: {
      title: 'Delete Account',
      description:
        'This action cannot be undone. This will permanently delete your account and remove all of your data from our servers.',
      whatWillBeDeleted: 'What will be deleted:',
      deleteItems: {
        account: 'Your user account and profile',
        projects: 'All your projects and images',
        segmentation: 'All segmentation data and results',
        settings: 'Account settings and preferences',
      },
      confirmationLabel: 'Please type {email} to confirm:',
      confirmationPlaceholder: 'Enter email to confirm',
      passwordLabel: 'Enter your password:',
      wrongCredentials: 'The e-mail or password is incorrect',
    },
    fillAllFields: 'Please fill in all required fields',
    passwordsDoNotMatch: 'Passwords do not match',
    passwordTooShort: 'Password must be at least 6 characters',
    passwordChanged: 'Password changed successfully',
    passwordsMatch: 'Passwords match',
    changingPassword: 'Changing password...',
    changePassword: 'Change Password',
    languageUpdated: 'Language updated successfully',
    themeUpdated: 'Theme updated successfully',
    appearanceDescription: 'Customize the appearance of the application',
    language: 'Language',
    languageDescription: 'Select your preferred language',
    theme: 'Theme',
    themeDescription: 'Choose light, dark, or system theme',
    light: 'Light',
    dark: 'Dark',
    system: 'System',
  },
  segmentation: {
    // Neurite-only editor controls.
    neurite: {
      setAsSoma: 'Set as soma',
      setAsNeurite: 'Set as neurite',
      assignDone: '{{assigned}} neurites assigned, {{unassigned}} could not be',
      assignFailed: 'Could not assign the neurites',
      somaLabel: 'Soma {{n}}',
      assign: 'Assign neurites to cells',
      assignHint:
        'Runs on the polygons as they are now, so corrections are included.',
      color: {
        label: 'Colour:',
        byClass: 'Class',
        byCell: 'Cell',
      },
      unassignedCount: '{{count}} neurite could not be assigned to a cell',
      unassignedCount_other:
        '{{count}} neurites could not be assigned to a cell',
    },

    selection: {
      selectAll: 'Select all',
      deselectAll: 'Deselect all',
      selected: '{{count}} selected',
    },
    resizeSidebar: 'Resize panel',
    // Shown when the server refuses a save as built on a stale read
    // (409 SEGMENTATION_STALE); see StaleSaveDialog.
    staleSave: {
      title: 'This frame changed on the server',
      body: 'It was updated after you opened it — for example a tracking run finished, or someone else saved it. Your unsaved edits were made on the earlier version and cannot be saved over the new one. Reload the frame to continue from its current state; your unsaved edits on this frame will be discarded.',
      reload: 'Reload frame',
      keepEditing: 'Keep editing',
      leftBehind:
        'A change to a frame you had already left was refused: that frame changed on the server in the meantime, so the change was not saved.',
      reloadedSince:
        'A change was refused because this frame had changed on the server. It has been reloaded since, so please make the change again.',
    },
    propagateToImages: {
      title: 'Propagate to other images: {{count}} microtubule(s)',
      description:
        'The chosen images get a copy at the same coordinates, beside what they already hold; an earlier copy of the same microtubule is replaced, the microtubules themselves never are. Use it only for images of the same field that are spatially aligned (registered); they are not aligned for you. A video gets the copy on every frame. This cannot be undone.',
      empty: 'This project has no other images.',
      chosen: '{{count}} of {{total}} chosen',
      selectAll: 'Select all',
      selectNone: 'Select none',
      otherSize: 'different size',
      busy: 'being segmented',
      segmented: 'already segmented',
      frames: '{{count}} frames',
      confirm: 'Propagate to {{count}} image(s)',
      failed: 'Failed to propagate to the other images',
      partial:
        '{{done}} of {{total}} images hold the microtubules now. Not, or not completely: {{names}}',
      origin: 'Left alone, because the microtubules come from there: {{names}}',
      noChange:
        'Nothing to change – the chosen images already have these shapes',
      success: 'Propagated to {{count}} image(s)',
    },
    trackOps: {
      propagateSelectedSuccess:
        'Microtubules propagated to the following frames: {{count}}',
      propagateSelectedPartial: '{{done}} of {{total}} microtubules propagated',
      deleteSelectedPartial: '{{done}} of {{total}} microtubules deleted',
      propagateSuccess:
        'Microtubule propagated to {{count}} following frame(s)',
      propagateFailed: 'Failed to propagate the microtubule',
      propagateSelectedFailed: 'Failed to propagate the selected microtubules',
      propagateNoChange:
        'Nothing to change – the following frames already have this shape',
      propagateSelectedNoChange:
        'Nothing to change – the following frames already have these shapes',
      deleteTrackSuccess: 'Track removed from {{count}} frame(s)',
      deleteTrackFailed: 'Failed to delete the track',
      deleteManyFrameSuccess:
        '{{count}} microtubules removed from this frame; the rest of their tracks is unchanged',
      deleteManyTrackSuccess:
        '{{count}} microtubules removed from every frame of the video',
      deleteFrameSuccess:
        'Microtubule removed from this frame; the rest of its track is unchanged',
      deleteFrameFailed: 'Failed to remove the microtubule from this frame',
      deleteScopeUnavailable:
        'The video is still loading — try deleting this microtubule again in a moment',
    },
    channelPicker: {
      title: 'Select channel to segment',
      description:
        'This project contains video frames with multiple channels. Choose which channel to segment.',
      confirm: 'Segment',
      titleMerge: 'Select channels to merge and segment',
      descriptionMerge:
        'Tick one or more channels. They are merged into one greyscale image and the model segments that. Intensity is still measured on every channel separately at export.',
    },
    mode: {
      view: 'View and navigate',
      edit: 'Edit',
      editVertices: 'Edit vertices',
      moveShape: 'Move shape',
      addPoints: 'Add points',
      create: 'Create',
      createPolygon: 'Create polygon',
      createPolyline: 'Create Polyline',
      slice: 'Slice',
      delete: 'Delete',
      deletePolygon: 'Delete polygon',
      erasePolyline: 'Eraser',
      assignNeurite: 'Assign to soma',
      unknown: 'Unknown',
    },
    shortcuts: {
      buttonText: 'Shortcuts',
      title: 'Keyboard Shortcuts',
      dialogTitle: 'Keyboard Shortcuts',
      footerNote:
        'These shortcuts work within the segmentation editor for faster and more convenient work.',

      // Categories
      categories: {
        modes: 'Edit Modes',
        actions: 'Actions',
        view: 'View Controls',
        navigation: 'Navigation',
      },

      // Mode shortcuts
      viewMode: 'View mode',
      editVertices: 'Edit vertices mode',
      addPoints: 'Add points mode',
      moveShape: 'Move shape mode',
      createPolygon: 'Create new polygon',
      sliceMode: 'Slice mode',
      deleteMode: 'Delete mode',
      eraserMode: 'Eraser (microtubules)',
      eraserRadius: 'Eraser radius: smaller / larger',

      // Action shortcuts
      save: 'Save',
      undo: 'Undo',
      redo: 'Redo',
      deleteSelected: 'Delete selected polygon',
      finishShape: 'Finish the current shape',

      // View shortcuts
      zoom: 'Zoom in/out',
      resetView: 'Reset view',
      fitToScreen: 'Fit to screen',

      // Navigation shortcuts
      cycleModes: 'Cycle through modes',
      cycleModesReverse: 'Cycle modes (reverse)',
      cancel: 'Cancel current operation',
      showHelp: 'Show this help',

      // Conditions
      requiresSelection: 'Requires polygon selection',

      // Legacy keys (kept for backward compatibility)
      v: 'View mode',
      e: 'Edit vertices mode',
      a: 'Add points mode',
      n: 'Create new polygon',
      s: 'Slice mode',
      d: 'Delete mode',
      shift: 'Hold for automatic point addition',
      ctrlZ: 'Undo',
      ctrlY: 'Redo',
      delete: 'Delete selected polygon',
      esc: 'Cancel current operation',
      plus: 'Zoom in',
      minus: 'Zoom out',
      r: 'Reset view',
    },
    tips: {
      header: 'Tips:',
      edit: {
        createPoint: 'Click to create a new point',
        holdShift: 'Hold Shift to automatically create sequence of points',
        closePolygon: 'Close polygon by clicking on the first point',
      },
      slice: {
        startSlice: 'Click to start slice',
        endSlice: 'Click again to complete slice',
        cancelSlice: 'Esc cancels slicing',
      },
      addPoints: {
        hoverLine: 'Hover cursor over polygon line',
        clickAdd: 'Click to add point to selected polygon',
        escCancel: 'Esc ends add mode',
      },
    },
    helpTips: {
      editMode:
        'Click to create a new point. Hold Shift to automatically create sequence of points. Close polygon by clicking on the first point.',
      slicingMode:
        'Click to start slice. Click again to finish slice. Esc cancels slicing.',
      pointAddingMode:
        'Hover cursor over polygon line. Click to add point to selected polygon. Esc exits adding mode.',
    },
    modeDescription: {
      view: 'Navigate and select polygons',
      edit: 'Move and modify vertices',
      addPoints: 'Add points between vertices',
      create: 'Create new polygons',
      createPolyline: 'Click to place points, double-click to finish polyline',
      slice: 'Split polygons with a line',
      delete: 'Remove polygons',
    },
    toolbar: {
      mode: 'Mode',
      keyboard: 'Key: {{key}}',
      requiresSelection: 'Requires polygon selection',
      requiresPolygonSelection: 'Requires polygon selection',
      resegment: 'Resegment frame',
      resegmentTooltipModel: 'Model: {{model}} · {{threshold}}',
      resegmentSuccess: 'Frame resegmented',
      resegmentFailed: 'Resegmentation failed',
      resegmentConfirmTitle: 'Replace existing polygons?',
      resegmentConfirmDescription:
        'Running the model will overwrite the current segmentation. Manual edits to polygons on this frame will be lost.',
      select: 'Select',
      undoTooltip: 'Undo (Ctrl+Z)',
      eraserRadius: 'Eraser radius',
      eraserRadiusHint: 'Eraser radius in image pixels. [ and ] change it too.',
      undo: 'Undo',
      redoTooltip: 'Redo (Ctrl+Y)',
      redo: 'Redo',
      zoomInTooltip: 'Zoom In (+)',
      zoomIn: 'Zoom In',
      zoomOutTooltip: 'Zoom Out (-)',
      zoomOut: 'Zoom Out',
      resetViewTooltip: 'Reset View (R)',
      resetView: 'Reset',
      leaveConfirmTitle: 'Save changes before leaving?',
      leaveConfirmDescription:
        'This frame has unsaved changes. If you leave without saving, they will be lost.',
      saveAndLeave: 'Save and leave',
      leaveWithoutSaving: 'Leave without saving',
      saveBeforeLeaveFailed:
        'Saving failed. Your changes are still here — try again, or leave without saving.',
      unsavedChanges: 'Unsaved changes',
      saving: 'Saving...',
      save: 'Save',
      keyboardShortcuts:
        'V: View • E: Edit • M: Move • A: Add • N: New • S: Slice • D: Delete',
      nothingToSave: 'All changes saved',
      sharedAcrossFrames: 'Saved and shared with the other frames ({{count}})',
      sharedElsewhereReload:
        'A save on another frame also updated this one. Your unsaved edits were kept — reload the frame to see the update.',
    },
    status: {
      polygons: 'polygons',
      vertices: 'vertices',
      visible: 'visible',
      hidden: 'hidden',
      selected: 'selected',
      saved: 'Saved',
      unsaved: 'Unsaved',
      noPolygons: 'No polygons',
      startCreating: 'Start by creating a polygon',
      polygonList: 'Polygon List',
      external: 'External',
      internal: 'Internal',
      polyline: 'Polyline',
    },
    // Object classes of the neurite/soma model. Deliberately NOT under
    // `sperm.part` — different model, different vocabulary.
    partClass: {
      neurite: 'Neurite',
      soma: 'Soma',
    },
    loading: 'Loading segmentation...',
    noPolygons: 'No polygons found',
    polygonNotFound: 'Polygon not found',
    invalidSlice: 'Invalid slice operation',
    sliceSuccess: 'Polygon sliced successfully',
    sliceFailed: 'Failed to slice polygon',
    instructions: {
      slice: {
        selectPolygon: '1. Click on a polygon to select it for slicing',
        placeFirstPoint: '2. Click to place the first slice point',
        placeSecondPoint:
          '3. Click to place the second slice point and perform slice',
        cancel: 'Press ESC to cancel',
      },
      create: {
        startPolygon: '1. Click to start creating a polygon',
        continuePoints:
          '2. Continue clicking to add more points (at least 3 needed)',
        finishPolygon:
          '3. Continue adding points or click near the first point to close the polygon',
        holdShift: 'Hold SHIFT to automatically add points',
        cancel: 'Press ESC to cancel',
      },
      createPolyline: {
        start: 'Click to place the first point of the microtubule',
        finish: 'Press Enter or double-click to finish the microtubule',
        holdShift: 'Hold SHIFT to add points automatically',
        cancel: 'Press ESC to cancel',
      },
      addPoints: {
        clickVertex: 'Click on any vertex to start adding points',
        clickVertexMt: 'Click a microtubule endpoint to start extending it',
        addPointsMt:
          'Click to add points, then press Enter or double-click to finish',
        addPoints:
          'Click to add points, then click on another vertex to complete. Click directly on another vertex without adding points to remove all points between them.',
        holdShift: 'Hold SHIFT to automatically add points',
        cancel: 'Press ESC to cancel',
        joinHint:
          'Click another polyline endpoint to join them — labels must match, unless one side is unlabelled',
      },
      editVertices: {
        selectPolygon: 'Click on a polygon to select it for editing',
        dragVertices: 'Click and drag vertices to move them',
        addPoints: 'Hold SHIFT and click a vertex to add points',
        deleteVertex: 'Double-click a vertex to delete it',
      },
      moveShape: {
        dragShape: 'Click and drag a shape to move it',
        rigid:
          'The whole shape moves — vertices keep their positions relative to each other',
      },
      erasePolyline: {
        dragToErase:
          'Drag over microtubules — the part under the eraser is removed; erasing through the middle splits one in two',
        radius: 'Radius: the slider in the top bar, or [ and ]',
        escCancels: 'Esc cancels the stroke',
      },
      deletePolygon: {
        scribbleToDelete:
          'Click or draw over shapes — everything the stroke touches is deleted when you release',
        escCancelsScribble: 'Esc cancels the stroke',
      },
      view: {
        selectPolygon: 'Click on a polygon to select it',
        navigation: 'Drag to pan • Scroll to zoom',
      },
      assignNeurite: {
        pickNeurite: 'Click a neurite to pick it up',
        clickSomas: 'Then click each soma it belongs to',
        clickAgainRemoves: 'Click an assigned soma again to remove it',
      },
      modes: {
        assignNeurite: 'Assign neurites',
        slice: 'Slice Mode',
        create: 'Create Polygon Mode',
        createPolyline: 'Create Microtubule Mode',
        addPoints: 'Add Points Mode',
        editVertices: 'Edit Vertices Mode',
        moveShape: 'Move Mode',
        deletePolygon: 'Delete Polygon Mode',
        erasePolyline: 'Eraser Mode',
        view: 'View Mode',
      },
      shiftIndicator: '⚡ SHIFT: Auto-adding points',
    },
  },
  auth: {
    signIn: 'Sign In',
    signUp: 'Sign Up',
    redirectingToDashboard: 'Redirecting to dashboard...',
    signOut: 'Sign Out',
    forgotPassword: 'Forgot Password?',
    resetPassword: 'Reset Password',
    dontHaveAccount: "Don't have an account?",
    alreadyHaveAccount: 'Already have an account?',
    signInWith: 'Sign in with',
    signUpWith: 'Sign up with',
    orContinueWith: 'or continue with',
    rememberMe: 'Remember me',
    emailRequired: 'Email is required',
    passwordRequired: 'Password is required',
    invalidEmail: 'Invalid email address',
    passwordTooShort: 'Password must be at least 6 characters',
    passwordsDontMatch: "Passwords don't match",
    successfulSignIn: 'Successfully signed in',
    successfulSignUp: 'Registration successful',
    verifyEmail: 'Please check your email to confirm your account',
    successfulSignOut: 'Signed out successfully',
    signOutFailed: 'Could not sign out. Please try again.',
    checkingAuthentication: 'Checking authentication...',
    loadingAccount: 'Loading your account...',
    processingRequest: 'Processing your request...',
    // SignIn page specific
    signInToAccount: 'Sign in to your account',
    accessPlatform: 'Access the microscopy segmentation platform',
    emailAddress: 'Email address',
    emailPlaceholder: 'you@example.com',
    password: 'Password',
    passwordPlaceholder: '••••••••',
    signingIn: 'Signing in...',
    redirectingToSignIn: 'Redirecting to sign-in...',
    fillAllFields: 'Please fill in all fields',
    // Toast messages
    signInSuccess: 'Successfully signed in',
    signInFailed: 'Sign in failed',
    registrationSuccess: 'Registration successful',
    registrationFailed: 'Registration failed',
    logoutFailed: 'Logout failed',
    profileUpdateFailed: 'Profile update failed',
    tokenMissing: 'Authentication token missing',
    tokenExpired: 'Authentication token expired',
    pleaseSignInAgain: 'Please sign in again',
    welcomeMessage: 'Welcome to the microscopy segmentation platform',
    confirmationRequired:
      'Confirmation text is required and must match your email address',
    agreeToTerms: 'By signing in, you agree to our',
    termsOfService: 'Terms of Service',
    and: 'and',
    privacyPolicy: 'Privacy Policy',
    // SignUp page specific
    createAccount: 'Create your account',
    signUpPlatform: 'Sign up to use the microscopy segmentation platform',
    confirmPassword: 'Confirm Password',
    passwordsMatch: 'Passwords match',
    passwordsDoNotMatch: 'Passwords do not match',
    agreeToTermsCheckbox: 'I agree to the',
    mustAgreeToTerms: 'You must agree to the terms and conditions',
    creatingAccount: 'Creating account...',
    alreadyLoggedIn: "You're already logged in",
    alreadySignedUp: "You're already signed up and logged in.",
    goToDashboard: 'Go to Dashboard',
    signUpFailed: 'Sign up failed',
    // Forgot Password specific
    enterEmailForReset: 'Enter your email address to reset password',
    sending: 'Sending...',
    sendNewPassword: 'Send New Password',
    emailSent: 'Email Sent',
    checkEmailForNewPassword:
      'If an account exists for this address, a reset link is on its way to your inbox. It can take a few minutes to arrive.',
    resetPasswordEmailSent:
      'If an account exists for this address, a password reset link has been sent',
    resetPasswordError: 'Failed to send password reset email',
    backToSignIn: 'Back to Sign In',
    didntReceiveEmail: "Didn't receive email?",
    rememberPassword: 'Remember your password?',
    tryAgain: 'Try Again',
    // Reset Password page specific
    enterNewPassword: 'Enter your new password',
    newPassword: 'New Password',
    confirmPasswordPlaceholder: 'Confirm your password',
    passwordRequirements: 'Password must be at least 8 characters long',
    resettingPassword: 'Resetting password...',
    passwordResetSuccess: 'Password Reset Successful',
    passwordResetSuccessMessage:
      'Your password has been successfully reset. You can now sign in with your new password.',
    invalidResetToken: 'Invalid Reset Link',
    invalidResetTokenMessage:
      'This password reset link is invalid or has expired. Please request a new password reset.',
    requestNewReset: 'Request New Reset',
  },
  profile: {
    title: 'Profile',
    about: 'About',
    activity: 'Activity',
    projects: 'Projects',
    papers: 'Papers',
    analyses: 'Analyses',
    recentProjects: 'Recent Projects',
    recentAnalyses: 'Recent Analyses',
    accountDetails: 'Account Details',
    accountType: 'Account Type',
    joinDate: 'Join Date',
    lastActive: 'Last Active',
    projectsCreated: 'Projects Created',
    imagesUploaded: 'Images Uploaded',
    segmentationsCompleted: 'Segmentations Completed',
    editProfile: 'Edit Profile',
    joined: 'Joined',
    copyApiKey: 'Copy API Key',
    collaborators: 'Collaborators',
    noCollaborators: 'No collaborators',
    connectedAccounts: 'Connected Accounts',
    connect: 'Connect',
    recentActivity: 'Recent Activity',
    noRecentActivity: 'No recent activity',
    statistics: 'Statistics',
    totalImagesProcessed: 'Total Images Processed',
    recentPublications: 'Recent Publications',
    viewAll: 'View All',
    noPublications: 'No publications yet',
    today: 'today',
    yesterday: 'yesterday',
    daysAgo: 'days ago',
    completionRate: 'completion rate',
    createdProject: 'Created project',
    completedSegmentation: 'Completed segmentation for',
    uploadedImage: 'Uploaded image',
    avatar: {
      uploadButton: 'Upload Avatar',
      selectFile: 'Select avatar image',
      cropTitle: 'Crop Your Avatar',
      cropDescription: 'Crop your avatar image to fit perfectly',
      zoomLevel: 'Zoom Level',
      cropInstructions: 'Drag to reposition, use slider to zoom',
      applyChanges: 'Apply Changes',
      processing: 'Processing...',
      invalidFileType: 'Invalid file type. Please select an image file.',
      fileTooLarge: 'File too large. Maximum size is 5MB.',
      cropError: 'Error processing image. Please try again.',
      uploadSuccess: 'Avatar uploaded successfully',
      uploadError: 'Failed to upload avatar. Please try again.',
    },
  },
  status: {
    segmented: 'Segmented',
    processing: 'Processing',
    queued: 'Queued',
    failed: 'Failed',
    no_segmentation: 'No segmentation',
    disconnected: 'Disconnected from server',
    error: 'ML service error',
    ready: 'Ready for segmentation',
    online: 'Online',
    offline: 'Offline',
    noPolygons: 'No polygons',
  },
  queue: {
    title: 'Segmentation Queue',
    connected: 'Connected',
    disconnected: 'Disconnected',
    waiting: 'waiting',
    processing: 'processing',
    resegmentSelected: 'Re-segment Selected ({{count}})',
    segmentSelected: 'Segment Selected',
    segmentSelectedWithCount: 'Segment Selected ({{count}})',
    selectNothingTooltip: 'Select images to segment',
    segmentMixed:
      'Segment {{new}} + Re-segment {{resegment}} ({{total}} total)',
    segmentTooltip:
      '{{new}} new images will be segmented, {{resegment}} selected images will be re-segmented',
    totalProgress: 'Total Progress',
    images: 'images',
    loadingStats: 'Loading statistics...',
    connectingMessage:
      'Connecting to server... Real-time updates will be available soon.',
    emptyMessage:
      'No images in queue. Upload images and add them to the queue for segmentation.',
    addingToQueue: 'Adding to queue...',
    cancelSegmentation: 'Cancel Segmentation',
    segmentationCancelled: '{{count}} segmentation cancelled',
    segmentationCancelled_other: '{{count}} segmentations cancelled',
    cancelFailed: 'Failed to cancel segmentation',
    // Cancel All functionality
    cancelAll: 'Cancel All',
    cancelAllTooltip: 'Cancel all {{count}} segmentation task(s)',
    confirmCancelAll: 'Cancel All Segmentations?',
    confirmCancelAllDescription:
      'You are about to cancel {{count}} segmentation task(s) across all your projects.',
    processingTasks: '{{count}} task(s) currently processing',
    queuedTasks: '{{count}} task(s) queued',
    cancelAllWarning:
      'This action cannot be undone. Cancelled tasks will need to be resubmitted.',
    confirmCancelAllButton: 'Yes, Cancel {{count}} Task(s)',
    cancellingAllSegmentations: 'Cancelling all segmentations...',
    allSegmentationsCancelled:
      'Successfully cancelled {{count}} segmentation(s)',
    affectedProjects: 'Affected {{count}} project(s)',
    cancelAllFailed: 'Failed to cancel segmentations',
    cancelAllError: 'Error cancelling segmentations',
    cancelling: 'Cancelling...',
    // Parallel processing
    processingSlots: 'Processing Slots',
    parallel: 'parallel',
    users: 'users',
    active: 'active',
    you: 'You',
    yourSlot: 'Your slot: #{{slot}}',
    concurrentUsers: 'Also processing: {{users}}',
    availableSlots: '{{count}} slot available',
    availableSlots_other: '{{count}} slots available',
    yourPosition: 'Your position',
    estimatedWait: 'Est. wait',
    allSlotsActive:
      'All processing slots are active - maximum parallel processing capacity reached',
    slotAvailable:
      'Processing slot available! Position #{{position}} (~{{waitTime}}m wait)',
  },
  toast: {
    // Generic messages
    error: 'An error occurred',
    success: 'Operation successful',
    info: 'Information',
    warning: 'Warning',
    loading: 'Loading...',
    // Common errors
    failedToUpdate: 'Failed to update data. Please try again.',
    fillAllFields: 'Please fill in all fields',
    operationFailed: 'Operation failed. Please try again.',
    // Error boundary
    unexpectedError: 'Unexpected Error',
    somethingWentWrong: 'Something went wrong. Please try again later.',
    somethingWentWrongPage: 'Something went wrong while loading this page.',
    returnToHome: 'Return to Home',
    // Project actions
    project: {
      created: 'Project created successfully',
      createFailed: 'Failed to create project',
      deleted: 'Project deleted successfully',
      deleteFailed: 'Failed to delete project',
      urlCopied: 'Project URL copied to clipboard',
      unshared: 'Project removed from shared',
      notFound: 'Project not found',
      invalidResponse: 'Server response was invalid',
      readyForImages: 'is ready for images',
      createdAtRootInstead: 'Project created at the top level',
      moveToFolderFailed:
        'It could not be filed into the current folder — move it there manually.',
      selected: '{{count}} image selected',
      selected_other: '{{count}} images selected',
      deleteSelected: 'Delete Selected',
    },
    // Profile actions
    profile: {
      consentUpdated: 'Consent preferences updated successfully',
      loadFailed: 'Failed to load profile data',
    },
    // Upload actions
    upload: {
      failed: 'Failed to refresh images after upload',
      cancelUpload: 'Cancel Upload',
      uploadCancelled: 'Upload cancelled',
      uploadCancelledSuccess: 'Upload cancelled successfully',
      redirectingToGallery: 'Redirecting to image gallery...',
    },
    // Segmentation actions
    segmentation: {
      saved: 'Segmentation saved successfully',
      failed: 'Segmentation failed',
      deleted: 'Polygon deleted',
      deletedCount: '{{count}} objects deleted',
      cannotDeleteVertex:
        'Cannot delete vertex - polygon needs at least 3 points',
      vertexDeleted: 'Vertex deleted successfully',
      joinClassMismatch:
        'These polylines have different labels and cannot be joined',
      started: 'Segmentation has started',
      completed: 'Segmentation completed successfully',
      completedWithCount: 'Segmentation complete! Found {{count}} objects',
      batchStarted: 'Segmentation started for {{count}} images',
      batchCompleted:
        '✅ {{count}} images segmented successfully ({{duration}}s)',
      batchCompletedWithErrors:
        '⚠️ Batch completed: {{successful}} successful, {{failed}} failed ({{duration}}s)',
      noPolygons: 'No segmentation polygons detected',
      reloadFailed:
        'Failed to load segmentation results. Please refresh the page.',
      autosaveFailed: 'Autosave failed - changes may be lost',
    },
    // Multi-channel canvas actions
    multiChannel: {
      allChannelsFailed: 'Failed to load image channels',
      someChannelsFailed: 'Some image channels failed to load',
    },
    // Success messages
    operationCompleted: 'Operation completed successfully',
    dataSaved: 'Data saved successfully',
    dataUpdated: 'Data updated successfully',
    // Connection messages
    reconnecting: 'Reconnecting to server...',
    reconnected: 'Connection to server restored',
    connectionFailed: 'Failed to restore connection to server',
    // Segmentation messages
    segmentationRequested: 'Segmentation request submitted',
    segmentationCompleted: 'Image segmentation completed',
    segmentationFailed: 'Segmentation failed',
    segmentationResultFailed: 'Failed to get segmentation result',
    segmentationStatusFailed: 'Failed to check segmentation status',
    // Export messages
    exportCompleted: 'Export completed successfully!',
    exportFailed: 'Export failed. Please try again.',
  },
  project: {
    // Segmentation-model picker, beside the project-type pill.
    changeSegmentationModel: 'Change the segmentation model',
    modelChoiceForType: 'Models available for this project type',
    modelOnlyOptionForType: 'The only model for this project type',
    modelUpdated: 'Segmentation model updated',
    modelUpdateFailed: 'Could not change the segmentation model',
    selected: '{{count}} image selected',
    selected_other: '{{count}} images selected',
    deleteSelected: 'Delete Selected',
    deleteAnnotations: 'Delete Annotations',
    addChannel: 'Add channel',
    manageChannels: 'Manage channels',
    removeChannel: 'Remove channel',
    removeChannelDescription:
      'Removes the channel from the {{frames}} selected frame(s). The per-frame images are deleted; for a channel added after upload they are the only copy.',
    removeChannelPick: 'Channel to remove',
    removeChannelSegSourceWarning:
      'This is the segmentation source. Without one the video is never segmented, and nothing else in the app will say so.',
    removeChannelTypeToConfirm: 'Type {{channel}} to confirm',
    removeChannelSuccess: 'Removed {{channel}} from {{frames}} frame(s)',
    removeChannelNoop: 'None of the selected frames had {{channel}}',
    removeChannelSegSourceCleared:
      'The video has no segmentation source left — set one before segmenting again.',
    removeChannelFailed: 'Could not remove the channel',
    addChannelSuccess: 'Added channel {{channels}} to {{frames}} frame(s)',
    addChannelAlignWarning:
      'Alignment failed on {{failed}} of {{frames}} frame(s) — only {{shifted}} were registered. The channels could not be correlated (no shared structure); the frames were added unshifted.',
    addChannelAlignWarningImplausible:
      'Alignment failed on {{failed}} of {{frames}} frame(s) — only {{shifted}} were registered. A clear offset was found but it was too large to be plausible, so it was discarded and the frames were added unshifted. Check that the added channel comes from the same field of view and is not cropped or shifted relative to the target video.',
    addChannelAlignWarningShape:
      'Alignment failed on {{failed}} of {{frames}} frame(s) — only {{shifted}} were registered. The added channel and the target frames have different pixel dimensions, so they could not be aligned; the frames were added unshifted.',
    addChannelFailed: 'Failed to add channel',
    addChannelDialog: {
      title: 'Add channel',
      description:
        'Add an extra channel to the selected frames by uploading a video/stack with the same number of frames, or a single image stamped onto every selected frame.',
      selectionSummary:
        '{{frames}} frame(s) across {{videos}} video(s) selected.',
      sourceLabel: 'Source file (video / stack / image)',
      dropPrompt: 'Drag & drop a file here, or click to select',
      dropInvalidType: 'Unsupported file type.',
      dropTooManyFiles: 'Only one file can be added at a time.',
      removeFile: 'Remove file',
      imageHint: 'Single image → stamped onto every selected frame.',
      videoHint:
        'Video/stack → must have exactly {{frames}} frame(s) and belong to a single video.',
      nameLabel: 'Channel name',
      namePlaceholder: 'e.g. GFP',
      alignLabel: 'Align to segmentation channel',
      alignHint:
        'Phase-correlation registration that corrects small stage drift.',
      multiVideoError:
        'A video/stack can only be added to frames of a single video. Select frames from one video, or upload a single image.',
      uploading: 'Uploading… {{percent}}%',
      adding: 'Adding…',
      confirm: 'Add channel',
    },
    annotationsDeleted: 'Annotations deleted for {{count}} image(s)',
    annotationsDeleteFailed:
      'Failed to delete annotations for {{count}} image(s)',
    deleteAnnotationsDialog: {
      title: 'Delete annotations?',
      description:
        'This deletes the segmentation annotations for {{count}} selected image(s). The images are kept but their segmentation results are removed. This cannot be undone.',
    },
    imagesDeleted: '{{count}} image deleted',
    imagesDeleted_other: '{{count}} images deleted',
  },
  export: {
    lostJob:
      'The server no longer knows about this export: it was most likely interrupted by a restart.',
    lostJobRestarted:
      'The server was restarted while this export waited for video tracking; it has been started again with the same settings.',
    startAgain: 'Start again',
    // Microtubule-only metric controls.
    // Neurite-only metric controls.
    neuriteMetrics: {
      title: 'Neurite metrics',
      description:
        'Assign each neurite to a soma and export per-cell tables with a developmental stage, plus an Intensity table with the intensity of somas and neurites on every channel.',
      classify: 'Filter out non-neuronal somas',
      classifyHint:
        'A fine-tuned classifier rejects growth cones and cell fragments. Rejected objects stay in the table with soma_neuronal = 0.',
      classifyOffWarning:
        'Without the filter, a neurite ending in the cell’s own growth cone looks like a connection between two cells. Connections will be over-reported and half of each length credited to the wrong object.',
    },
    mtKymographs: {
      title: 'Kymograph velocity analysis',
      description:
        'Detect moving particles on a kymograph for each microtubule and export their velocities.',
      enable: 'Include kymograph analysis',
      velocityMetrics: 'Velocity metrics (CSV)',
      segmentedImages: 'Segmented kymograph images (PNG)',
      modeKymograph: 'Kymograph (space × time)',
      modeProfiles: 'Intensity profiles (per image)',
      singleFrameHint:
        'Single frame — a kymograph needs a time series, so only the intensity profile is exported.',
      profilesHint:
        'Exports one matplotlib plot of intensity vs. position per frame, plus the intensity CSV.',
      lineWidthLabel: 'Line width (px)',
      lineWidthHelp:
        'Width of the line sampled along each microtubule, measured across it. 1 samples a single pixel. Applies to kymographs and intensity profiles alike.',
      lineReduceLabel: 'Across width',
      lineReduceHelp:
        'How the pixels across the width become one value. Mean matches ImageJ; max is brighter but biased by single hot pixels.',
      lineReduceMean: 'Mean',
      lineReduceMax: 'Max',
      minIntensityLabel: 'Min. trajectory intensity',
      minIntensityHelp:
        'Drop trajectories dimmer than this many raw intensity counts above their own background. Absolute, so it does not depend on image scaling — but it is not comparable between channels. Empty keeps all. It applies only to automatically detected trajectories: saved kymograph edits are exported as saved.',
      trackedSelectionNotice:
        'For tracked videos the selection only decides which videos are exported; their kymographs always use every frame. Partly selected: {{videos}}.',
    },
    mt: {
      sectionTitle: 'Microtubule metrics',
      sectionDescription:
        'Per-MT length, area, and per-channel intensity from the raw ND2/TIFF file. Background-corrected using the median of pixels outside the dilated MT mask.',
      intensityNote:
        'Per-channel signal intensity — including the summed (integrated) intensity — is always computed for every channel and written to the metrics spreadsheet. No selection needed.',
      wideNote:
        'Each channel gets its own row in metrics.csv (see the "channel" column). A companion metrics_wide.csv — an extra sheet in metrics.xlsx — puts all channels of the same microtubule on one row, one column set per channel.',
      thicknessLabel: 'MT thickness (px)',
      thicknessHelp:
        'Width of the sampling band along each polyline. 5 px matches typical microtubule diameter in 100x widefield.',
      marginLabel: 'Background margin (× thickness)',
      marginHelp:
        'Excludes pixels within this radius (thickness × multiplier) of any MT from the background. Higher = more conservative.',
    },
    // Dialog headers
    advancedExport: 'Advanced Export',
    advancedOptions: 'Advanced Export Options',
    configureSettings:
      'Configure your export settings to create a comprehensive dataset package',
    // Tabs
    general: 'General',
    visualization: 'Visualization',
    formatsTab: 'Formats',
    // Content selection
    exportContents: 'Export Contents',
    selectContent: 'Select which content types to include in your export',
    includeOriginal: 'Include original images',
    includeVisualizations: 'Include visualizations with numbered polygons',
    includeDocumentation: 'Include documentation and metadata',
    // Image selection
    selectedImages: 'Selected Images',
    imagesSelected: '{{count}} of {{total}} images selected',
    selectAll: 'Select All',
    allSelected: 'All {{count}} images selected',
    selectAllProject: 'Select All {{count}} images',
    selectNone: 'Select None',
    imageSelection: 'Image Selection',
    chooseImages: 'Choose which images to include in the export',
    searchImages: 'Search images...',
    sortBy: 'Sort by',
    sortOptions: {
      date: 'Date',
      name: 'Name',
      status: 'Status',
    },
    showingImages: 'Showing {{start}}-{{end}} of {{total}}',
    noImagesFound: 'No images found',
    // Quality settings
    qualitySettings: 'Quality Settings',
    imageQuality: 'Image Quality',
    compressionLevel: 'Compression Level',
    outputResolution: 'Output Resolution',
    // Visualization settings
    colorSettings: 'Color Settings',
    backgroundColor: 'Background Color',
    strokeColor: 'Stroke Color',
    strokeWidth: 'Stroke Width',
    fontSize: 'Font Size',
    showNumbers: 'Show polygon numbers',
    showLabels: 'Show labels',
    // Scale conversion
    scaleConversion: 'Scale Conversion',
    pixelToMicrometerScale: 'Pixel Size',
    scaleDescription:
      'Specify how many micrometers one pixel represents to convert measurements',
    scaleMicrotubuleHint:
      "For microtubule videos, each video uses the pixel size stored in its own file, and this value only fills in for videos without one. A value you type here replaces it for every video in the metrics sheets; the kymographs keep each video's own.",
    scalePlaceholder: 'e.g., 0.5 (1 pixel = 0.5 µm)',
    scaleUnit: 'µm/pixel',
    scaleWarning:
      'Note: Scale value above 1 µm/pixel indicates very low magnification. Please verify.',
    // Format options
    outputSettings: 'Output Settings',
    exportFormatsLabel: 'Export Formats',
    exportToZip: 'Export to ZIP archive',
    generateExcel: 'Generate Excel metrics',
    includeCocoFormat: 'Include COCO format annotations',
    includeJsonMetadata: 'Include JSON metadata',
    microtubuleAnnotationsNote:
      'Microtubule projects export annotations as ImageJ RoiSet + CVAT 1.1 (always included), each carrying the tubulin type class. COCO/YOLO/JSON are not used for microtubules.',
    // Progress and status
    preparing: 'Preparing export...',
    processing: 'Processing {{current}} of {{total}}',
    processingExport: 'Processing...',
    packaging: 'Creating package...',
    completed: 'Export completed',
    downloading: 'Downloading...',
    cancelling: 'Cancelling...',
    cancelled: 'Export cancelled',
    cancelExport: 'Cancel Export',
    // Connection status
    connected: 'Connected',
    disconnected: 'Disconnected',
    reconnecting: 'Reconnecting...',
    // Buttons
    startExport: 'Start Export',
    cancel: 'Cancel',
    download: 'Download',
    retry: 'Retry',
    close: 'Close',
    // Error messages
    exportError: 'Export failed',
    exportFailed: 'Export failed',
    exportComplete: 'Export completed',
    metricsExportComplete: 'Metrics export completed',
    connectionError: 'Connection lost during export',
    serverError: 'Server error occurred',
    invalidSelection: 'Please select at least one image',
    noData: 'No data available for export',
    segmentationData: 'Segmentation Data',
    spermMetrics: 'Sperm Metrics',
    cocoFormat: 'COCO Format',
    cocoFormatTitle: 'COCO Format Export',
    downloadJson: 'Download JSON',
    exportFormats: {
      yolo: 'YOLO Format',
      excel: 'Excel Format',
      json: 'JSON Format',
    },
    // Progress panel specific
    title: 'Export Progress',
    readyToDownload: 'Export ready for download',
    fallbackMode: 'Polling mode',
    fallbackMessage:
      'Using polling for progress updates due to connection issues',
  },
  // Export dialog
  // Standalone image action messages (used without prefix)
  imageDeleted: 'Image deleted successfully',
  deleteImageFailed: 'Failed to delete image',
  deleteImageError: 'Error deleting image',
  imageAlreadyProcessing: 'Image is already being processed',
  processImageFailed: 'Failed to process image',

  exportDialog: {
    title: 'Export Options',
    includeMetadata: 'Include metadata',
    includeSegmentation: 'Include segmentation',
    includeObjectMetrics: 'Include object metrics',
    exportMetricsOnly: 'Export only metrics (XLSX)',
    selectImages: 'Select images to export',
    selectAll: 'Select All',
    selectNone: 'Deselect All',
    noImagesAvailable: 'No images are available',
  },
  docs: {
    // Header
    badge: 'Documentation',
    title: 'SpheroSeg Documentation',
    subtitle:
      'Everything the platform does, for all seven project types — searchable',
    backTo: 'Back to {{page}}',

    // Search
    search: {
      placeholder: 'Search the documentation…',
      hint: 'Press / to search. Matching sections are filtered and highlighted.',
      results: '{{count}} matching section(s)',
      noResults: 'Nothing matches your search',
      noResultsHint:
        'Try a shorter query, or a term such as "channel", "kymograph", "export" or "threshold".',
      clear: 'Clear search',
    },

    // Navigation
    navigation: 'Navigation',
    nav: {
      introduction: 'Introduction',
      gettingStarted: 'Getting started',
      projectTypes: 'Project types',
      uploadingImages: 'Uploading data',
      videosChannels: 'Videos & channels',
      modelSelection: 'Models',
      segmentationProcess: 'Segmentation',
      segmentationEditor: 'Editor',
      kymographs: 'Kymograph editor',
      exportFeatures: 'Export',
      automatedEssays: 'Automated Essays',
      segmenter: 'Segmenter',
      sharedProjects: 'Sharing',
      publicApi: 'Public API',
      troubleshooting: 'Troubleshooting',
    },

    // Introduction
    introduction: {
      title: 'Introduction',
      whatIs: 'What is SpheroSeg?',
      description:
        'SpheroSeg is a platform for AI-assisted segmentation and measurement of microscopy images and time-lapse videos. It ships seven project types backed by thirteen segmentation models, a polygon and polyline editor, cross-frame microtubule tracking, and a batch export pipeline.',
      developedBy:
        'The platform was developed by Ing. Michal Průšek, a PhD student at the Faculty of Nuclear Sciences and Physical Engineering, Czech Technical University in Prague, and a researcher at the Institute of Information Theory and Automation of the Czech Academy of Sciences (ÚTIA), under the supervision of Ing. Adam Novozámský, Ph.D., and Prof. Ing. Filip Šroubek, Ph.D., DSc., in collaboration with researchers from the Institute of Biochemistry and Microbiology at UCT Prague.',
      addresses:
        'It began with the hard problem of delineating spheroid boundaries in microscopy, and now covers disintegrating spheroids, wound-healing assays, sperm morphology, microtubule time-lapses, microcapsules and cultured neurons — each with its own model, measurements and export format.',
    },

    // Getting started
    gettingStarted: {
      title: 'Getting started',
      accountCreation: 'Creating an account',
      accountDescription:
        'Sign-up is open — there is no approval queue. An account keeps your projects, images and results together.',
      accountSteps: {
        step1: 'Go to the sign-up page',
        step2: 'Enter your email address and choose a password',
        step3: 'Complete your profile with your name and institution',
        step4:
          'Switch the language with the language icon beside your profile in the header (also in Settings, with the theme) — the segmentation model is set per project',
      },
      firstProject: 'Creating your first project',
      projectDescription:
        'A project holds images and the segmentations made from them. Its type decides which models you can run, what the editor shows and how results are exported — so choose it deliberately. To find one again, type its name in the search box above the gallery: it searches every folder at once, ignoring case and accents.',
      projectSteps: {
        step1: 'From your dashboard, click "New Project"',
        step2: 'Enter a name and an optional description',
        step3:
          'Pick the project type that matches your specimen — it is required and nothing is preselected (see Project types below)',
        step4: 'Click "Create Project", then upload your data',
      },
    },

    // Project types
    projectTypes: {
      title: 'Project types',
      description:
        'Every project has a type, chosen when you create it. The type is not a label: it decides which models are available, what geometry they produce, which panels the editor shows and which files you get on export.',
      types: {
        spheroid: {
          name: 'Spheroids (standard)',
          bestFor:
            'For: cellular spheroids in bright field or phase contrast. The only type offering a choice of model — five of them.',
          output: 'Output: closed polygons with optional holes.',
        },
        spheroidInvasive: {
          name: 'Disintegrated spheroids',
          bestFor:
            'For: spheroids dispersing into a matrix. The headline number is the outside-core fraction (Index B); the core-anchored Disintegration Index is exported beside it.',
          output:
            'Output: closed polygons, with the dense core predicted as its own class and drawn green.',
        },
        wound: {
          name: 'Wound healing',
          bestFor:
            'For: scratch-assay time-lapses. Adds a closure curve over the whole series.',
          output:
            'Output: closed polygons covering the open wound, plus a wound-area-over-time sheet and chart.',
        },
        sperm: {
          name: 'Sperm',
          bestFor:
            'For: sperm morphology, measured part by part — head, midpiece and tail with the default model, or head and tail only with the two-part model.',
          output:
            'Output: open polylines carrying a part class and an instance id, colour-coded green, orange and cyan.',
        },
        microtubules: {
          name: 'Microtubules',
          bestFor:
            'For: IRM microtubule time-lapses, with cross-frame tracking, per-channel intensity and kymographs.',
          output:
            'Output: open polylines with a stable track id; exported as ImageJ ROIs and CVAT rather than COCO or YOLO.',
        },
        microcapsule: {
          name: 'Microcapsules',
          bestFor:
            'For: round microcapsules in bright field, including capsules that touch each other.',
          output:
            'Output: one closed polygon per capsule. Capsules cut off by the image border are excluded from the metrics.',
        },
        neurite: {
          name: 'Neurites & somas',
          bestFor:
            'For: cultured neurons in fluorescence microscopy. There are two models: the default reads the tubulin channel alone; the classical one segments a merge of the channels you tick, for images where a cell is only visible when several channels are taken together. The question is how much of a cell is body and how much is process.',
          output:
            'Output: closed polygons in two classes — soma (the cell body) and neurite (the processes) — drawn magenta and cyan. The export measures every cell and also the intensity of somas and neurites on every channel.',
        },
      },
      note: 'Pick the type before you upload.',
      noteText:
        'Model compatibility follows the project type, so changing it later means existing results cannot be re-run with the model that produced them.',
    },

    // Uploading data
    uploadImages: {
      title: 'Uploading data',
      description:
        'The platform accepts both still images and time-lapse data. A video, ND2 or multi-page TIFF becomes a container with one entry per frame.',
      formats: 'Accepted formats and limits',
      formatsTable: {
        kind: 'Kind',
        extensions: 'Formats',
        limit: 'Maximum size',
        imagesLabel: 'Still images',
        imagesLimit: '20 MB per file',
        videosLabel: 'Videos and stacks',
        videosLimit: '100 GB per file',
      },
      methods: 'How to upload',
      methodsDescription: 'Three equivalent ways:',
      methodsList: {
        dragDrop: 'Drag and drop files onto the upload area',
        browse: 'Click the upload area to browse for files',
        batch:
          'Drop a whole folder — it is walked recursively, up to 10 000 files per batch',
        autoSegment:
          'Tick "Auto-segment images after upload" to queue everything as it lands',
      },
      tiffNote: 'A TIFF can be either.',
      tiffNoteText:
        'A TIFF is handled as a stack when it is larger than 20 MB or actually contains more than one page — the file header is inspected, so even a small multi-channel TIFF is handled correctly. The one exception is a single-page colour (RGB) TIFF: that is a photograph and stays an ordinary image whatever its size, up to 512 MB.',
      note: 'For the best results:',
      noteText:
        'make sure your images have good contrast between the object and the background, and that the file carries its pixel calibration if you want measurements in micrometres. A video upload is one long request — transfer and frame extraction happen together, so a large ND2 takes time.',
    },

    // Videos & channels
    videosChannels: {
      title: 'Videos, frames and channels',
      description:
        'Time-lapse and multi-channel data get their own handling: a container row for the recording, one entry per frame, and a channel list you control from the editor.',
      containers: 'Containers and frames',
      containerFacts: {
        frames:
          'One upload becomes one container plus one entry per frame; frames are numbered from 1 in the interface. The kymograph editor counts frames from 1 too, as the video editor’s frame counter does, while the start_frame and end_frame columns of the kymograph export are 0-based frame indices; deleting a frame shifts the editor’s numbers of the later frames but not these indices.',
        hidden:
          'The container itself is never shown in the gallery and is never segmented — only frames are.',
        positions:
          'An ND2 recorded at several stage positions becomes one project entry per position.',
        calibration:
          'Pixel size and frame interval are read from the file when present and used to convert measurements automatically.',
      },
      channels: 'Channels',
      channelsDescription:
        'Each channel is stored as its own image per frame. Exactly one channel can be the segmentation source — the channel the model reads.',
      channelControls: {
        visibility: 'A checkbox includes the channel in the composite view',
        color: 'A colour swatch sets its overlay tint',
        rename: 'Double-click the name to rename it',
        opacity: 'A slider sets its opacity from 0 to 100 %',
        source: 'The segmentation source is marked with "● src"',
      },
      sourceNote: 'Check the segmentation source.',
      sourceNoteText:
        'When no channel name is recognisable, none is marked as the source and the first channel is used. For microtubule work that matters: the model is IRM-only, so pointing it at a fluorescence channel produces confident polylines with nothing underneath them.',
      windowLevel: 'Displaying 16-bit data',
      windowLevelDescription:
        'High-bit-depth frames are windowed for display with Min and Max sliders, plus Brightness and Contrast. Above them, a histogram of the active channel shares the axis of the sliders and draws the window over the data, and Auto fits Min and Max to the current frame the way Auto does in ImageJ; each further press saturates more. The window is per channel, not shared: a channel is auto-fitted to its own data the first time you see it, keeps your cutoffs afterwards, and only widens its range as brighter frames arrive. Min, Max, Brightness and Contrast are remembered for each image (a video counts as one image) and for your account, without saving: the image opens as you last left it, even after a reload or on another computer. Channels you never adjusted keep auto-fitting, and Reset returns the image to the auto-fit. Channel colours and opacities are remembered too. Smooth image, at the top of the Display card, blends neighbouring pixels when you zoom in; turn it off to see each image pixel as a sharp square. That switch is remembered in this browser, and Reset leaves it alone.',
      navigation: 'Moving through frames',
      keys: {
        step: 'Previous / next frame',
        play: 'Play or pause — a fixed 10 fps that stops at the last frame',
      },
      mtExtras: 'Extras for microtubule projects',
      mtExtrasList: {
        registration:
          'Channel registration at upload: aligns every channel to the first by a whole-pixel translation, so nothing is interpolated.',
        addChannel:
          'Add channel: attach another channel to selected frames afterwards, either one image stamped onto every frame or a video paired frame by frame.',
        tracking:
          'Cross-frame tracking runs automatically once every frame is finished, giving each filament a stable identity and colour. Before it runs, each frame segmented from the project page is decoded once more with the curves of its two neighbouring frames, so a filament is split the same way from frame to frame; a frame you have edited, or re-segmented in the editor, is left as it is.',
        kymographs:
          'Once a video has tracked microtubules, the project page offers a Kymographs view and the video editor a Kymographs button that opens the kymograph editor.',
        flatField:
          'Uneven illumination (flat field), asked at upload: after you drop an .nd2 or .tif into a microtubule project, the app asks whether to correct it. Answering yes needs an image of a fluorescent solution for each fluorescent channel, focused on the glass and taken with the same objective, laser, TIRF angle and magnification, on the same part of the camera chip (or a larger one if both files are .nd2: one image of the whole chip then serves every crop). The frames themselves are then corrected, once and for good, so a filament in a corner looks and measures much closer to the same filament in the centre (uncorrected, corners read up to about 40 % dimmer), and the editor, the segmentation, the kymographs and the exports all use the corrected pictures. The original data are kept as recorded. The solution image is needed because a raw TIRF frame looks evenly lit: about 90 % of every pixel is the camera offset, and the unevenness is in the few counts above it. Without a reference nothing is corrected; IRM, added channels, still images and movies uploaded as .mp4 or .avi (encoded frames, not camera counts) never are. A reference of another laser line, one too dim for a reliable profile, one recorded with another camera, magnification or part of the chip, one with a bubble or an edge in it, or a saturated one is not used, and the upload card says why.',
      },
    },

    // Models
    modelSelection: {
      title: 'Models',
      description:
        'Thirteen models, each locked to the project types it was made for. The picker only offers compatible models: standard spheroid projects choose among five, sperm projects and neurite & soma projects between two each, and every other type has exactly one.',
      spheroidModels: 'Spheroid models — choose one',
      specialisedModels: 'Specialised models — tied to one project type',
      models: {
        hrnet: {
          name: 'HRNet (Balanced)',
          inferenceTime: 'About 0.20 s per image',
          bestFor:
            'Best for: a balanced starting point when boundaries and speed both matter.',
          description:
            'Keeps a high-resolution branch throughout the network instead of encoding then decoding, which preserves boundary detail.',
        },
        cbam: {
          name: 'CBAM-ResUNet (Precise)',
          inferenceTime: 'About 0.38 s per image',
          bestFor:
            'Best for: publication figures and difficult boundaries, at roughly twice HRNet’s cost.',
          description:
            'Residual U-Net with channel and spatial attention at every stage — the most precise boundaries of the five.',
        },
        unet: {
          name: 'UNet (Fastest)',
          inferenceTime: 'About 0.18 s per image',
          bestFor:
            'Best for: large batches where turnaround matters more than the last percent of accuracy.',
          description:
            'A plain U-Net trained on the SpheroHQ dataset and optimised for throughput.',
        },
        segformer: {
          name: 'SegFormer',
          inferenceTime: 'About 0.20 s per image',
          bestFor:
            'Best for: highest reported accuracy on bright-field spheroids — 93 % IoU.',
          description:
            'Transformer-based (SegFormer-B0): a hierarchical encoder with a lightweight all-MLP decoder.',
        },
        mamba: {
          name: 'Mamba-UNet',
          inferenceTime: 'About 0.24 s per image',
          bestFor:
            'Best for: images unlike the training data — another lab, unknown optics, drug-treated or unusual morphologies.',
          description:
            'U-Net with a bidirectional state-space bottleneck, chosen for out-of-distribution robustness.',
        },
        disintegration: {
          name: 'Spheroid Disintegration',
          inferenceTime:
            'About 0.70 s per image · no threshold — the decision is an argmax',
          bestFor: 'Used by: Disintegrated spheroid projects.',
          description:
            "UNet++ with an EfficientNet-B5 encoder predicting three classes — background, corona and dense core. The core is predicted directly rather than inferred, which is what makes the outside-core fraction and the Disintegration Index trustworthy. When the image's pixel size is known — from its file or the project header — and lies between 0.64 and 2.56 µm/px, the frame is resampled to the 1.28 µm/px the model was validated at, and the outlines are mapped back onto your image.",
        },
        wound: {
          name: 'Wound Healing',
          inferenceTime: 'About 0.03 s per image',
          bestFor: 'Used by: Wound healing projects.',
          description:
            'U-Net with a MiT-B5 encoder for binary wound segmentation, 90 % IoU on an external test set. It works at 256×256 internally and upsamples, which is why it is fast and why very fine edge detail is smoothed.',
        },
        sperm: {
          name: 'Sperm Morphology',
          inferenceTime: 'About 0.30 s per image',
          bestFor:
            'Used by: Sperm projects, as the default. Measures three parts per cell — head, midpiece and tail.',
          description:
            'Multi-class instance segmentation producing head, midpiece and tail as polylines natively, via skeleton extraction rather than thresholded blobs.',
        },
        spermTwoPart: {
          name: 'Sperm Morphology (head + tail)',
          inferenceTime:
            'About 0.30 s per image — the same pipeline as Sperm Morphology',
          bestFor:
            'Used by: Sperm projects, when you pick it instead of the default. For material annotated and measured as head and tail only, with no separate midpiece.',
          description:
            'The same architecture as Sperm Morphology, fine-tuned from it on sperm annotated as head and tail only. Each cell comes back as two polylines — the head, which here covers the whole helical part, welded to the tail — so the head–tail boundary is learned rather than obtained by folding the midpiece into a neighbouring part.',
        },
        microtubule: {
          name: 'Microtubule (V16)',
          inferenceTime:
            'About 0.6–2.5 s per frame · threshold fixed at 0.995 and not user-settable',
          bestFor: 'Used by: Microtubule projects. IRM images only.',
          description:
            'An nnU-Net ResEnc-M network predicts the filament foreground, then a curvature-bounded instancer separates it into individual centerlines, resolving every crossing under a hard curvature bound. Trained entirely on synthetic frames. Runtime scales with the number of filaments, not just frame size.',
        },
        microcapsule: {
          name: 'Microcapsule',
          inferenceTime: 'About 0.30 s per image',
          bestFor: 'Used by: Microcapsule projects.',
          description:
            'A compact U-Net distilled from Meta SAM 3, with a watershed to separate touching capsules. Capsules cut off by the image border are flagged and left out of the metrics.',
        },
        neuriteSoma: {
          name: 'Neurite / Soma',
          inferenceTime:
            'About 12 s for a 2048 × 2048 frame · no threshold — the decision is an argmax',
          bestFor:
            'Used by: Neurite & soma projects. Fluorescence, tubulin channel only.',
          description:
            'An nnU-Net v2 ResEnc-M ensemble of three folds, averaged in logit space with mirroring test-time augmentation and a clDice topology term that keeps thin processes connected rather than beaded. Held-out Dice 0.832 neurite / 0.915 soma. Trained on Leica confocal data at about 0.180 µm/px — at half that pixel size each soma tends to come back split in two, so validate soma counts first.',
        },
        neuriteSomaMerged: {
          name: 'Neurite / Soma (merged channels)',
          inferenceTime:
            'About 2.6 s for a 1024 × 1024 frame · no threshold — the decision is an argmax',
          bestFor:
            'Used by: Neurite & soma projects, when you pick it. For fluorescence images where a cell shows when several channels are taken together, with reasonably bright staining.',
          description:
            'An nnU-Net v2 ResEnc-M ensemble of four folds, averaged in logit space with mirroring test-time augmentation. Before segmenting you tick one or more channels; each is normalised to its own background noise and they are merged by pixel-wise maximum into one greyscale image, which is what the network sees. Trained on 15 frames corrected by hand, from four wells, at about 0.18 µm/px. Each well was held out once: Dice 0.843 neurite / 0.879 soma. That is the score of one fold; the ensemble has no held-out frames left to measure it on. On dim staining it finds only part of the neurites and often no somas, so check those images in the editor. It also marks large untidy cell bodies as somas, which an annotator may have left out.',
        },
      },
      howToSelect: 'Choosing a model',
      selectionSteps: {
        step1:
          'Open a project — the model sits at the top, immediately right of the project type',
        step2:
          'The picker offers only models that project type can run, and starts on the most accurate one',
        step3:
          "Select the images you want and click Segment; the project's model is used",
        step4:
          'The detection threshold is fixed per model — and two models have none at all, deciding by argmax — so there is nothing to tune per run',
        step5:
          'On a multi-channel video, choose which channel the model should read',
        step6:
          "Only the project's owner can change the model; collaborators segment with the owner's choice",
      },
      thresholdNote: 'Detection thresholds are fixed per model.',
      thresholdNoteText:
        'There is no threshold control in the interface: each model that uses a threshold applies the cut it was validated with — the microtubule model’s is 0.995 — and two models (Spheroid Disintegration, Neurite / Soma) have none at all: they decide by argmax. The classical neurite model has no setting either: it derives its cut from each image’s own noise. Lowering a threshold does not find more real objects — it finds more with weaker evidence, and on a non-IRM channel the microtubule output does not follow the image at any setting. If detections are missing, check the input channel instead.',
      tip: 'Tip:',
      tipText:
        'Start with the default model. Reach for CBAM-ResUNet when boundaries matter more than speed, and for Mamba-UNet when your images do not look like anyone’s training set.',
    },

    // Segmentation process
    segmentationProcess: {
      title: 'The segmentation process',
      description:
        'Segmentation runs in the background on a queue, so you can keep working while a batch processes. Progress arrives live.',
      queueBased: 'Queue-based processing',
      queueDescription: 'The queue is built for large batches:',
      queueFeatures: {
        realTime:
          'Live status: progress arrives over a WebSocket, with an HTTP fallback so a dropped connection never strands a job',
        batch: 'Batch processing: up to 10 000 images in one submission',
        priority:
          'Fair scheduling: users who were recently served are deprioritised, so one long video cannot monopolise the GPU',
        recovery:
          'Recovery: interrupted work is retried rather than lost, with the error reported',
      },
      workflow: 'The workflow',
      workflowSteps: {
        step1: 'Upload your images or videos into a project',
        step2: 'Select the images to process, or none to process all of them',
        step3:
          "Press Segment — the project's model is used, so there is nothing to pick",
        step4:
          'On a multi-channel video, pick the channel the model should read',
        step5: 'Watch progress on the status indicators',
        step6: 'Open any image in the editor to review and correct the result',
      },
      polygonTypes: 'What the models produce',
      polygonDescription: 'Two kinds of geometry, depending on the model:',
      polygonTypesList: {
        external:
          'External polygons: the object outline — spheroids, wounds, capsules',
        internal:
          'Internal polygons: holes inside an object, subtracted from its area',
        polyline:
          'Polylines: open paths with a length but no area, produced by the microtubule and sperm models',
      },
      processingNote: 'Processing time depends on the model:',
      processingTimes:
        'the wound model takes about 0.03 s per image and the spheroid models about 0.2–0.4 s, while the microtubule model takes around 0.6–2.5 s per frame because separating individual filaments is the expensive part.',
    },

    // Editor
    segmentationEditor: {
      title: 'The segmentation editor',
      description:
        'Where you review and correct results. Edit modes (some only in the project types they serve), full keyboard control, and panels that change with the project type.',
      editingModes: 'Edit modes',
      modes: {
        view: {
          title: 'View (V)',
          description:
            'Select, pan and zoom. Clicking a shape selects it and switches to Edit vertices.',
        },
        editVertices: {
          title: 'Edit vertices (E)',
          description:
            'Drag vertices to refine a boundary. Right-click a vertex to delete it. Needs a shape selected.',
        },
        addPoints: {
          title: 'Add points (A)',
          description:
            'Insert vertices, extend a polyline from its nearer end, or join two polylines end to end. Needs a shape selected.',
        },
        createPolygon: {
          title: 'Create polygon (N)',
          description:
            'Click out a closed shape; click near the first point to close it. Minimum three points.',
        },
        createPolyline: {
          title: 'Create polyline (P)',
          description:
            'Click out an open path for a microtubule or a sperm part. Finish with Enter or a double-click.',
        },
        sliceMode: {
          title: 'Slice (S)',
          description:
            'Cut a shape with a two-click line. Works on closed polygons and on polylines. The larger half stays the original shape (with its track, if it has one); both halves keep whether it is an outline or a hole, its class and its type label.',
        },
        erasePolyline: {
          title: 'Eraser (X)',
          description:
            'Microtubule projects only. Drag over microtubules: the part under the eraser disappears as you draw, and erasing through the middle of one splits it in two — no selection needed. Set the radius (in image pixels) with the slider in the top bar or with [ and ]. The longest piece keeps the microtubule’s track, name and colour; the other pieces become new microtubules in this frame. Every piece keeps its type label. A tracked microtubule erased completely is removed from this frame only, on the server, and that cannot be undone. If the video’s segmentation source is a channel added as one image stamped onto its frames, saving also copies the frame to the other frames that image covers, so the cut reaches them too. Esc cancels the stroke; everything else a stroke does is one undo step.',
        },
        deletePolygon: {
          title: 'Delete polygon (D)',
          description:
            'Click or draw over shapes: everything the stroke touches fades, and is deleted when you release the button. Esc cancels the stroke. Undo brings untracked shapes back. Tracked microtubules are removed on the server and cannot be undone, so you are first asked, once for all of them, whether to remove them from this frame or from the whole video. The mode stays active.',
        },
      },
      keyFeatures: 'What the editor gives you',
      features: {
        undoRedo:
          'Undo and redo over shape geometry and fields. History is per frame and resets when you change image.',
        saving:
          'Saving is explicit: the Save button or Ctrl+S. Leaving through a breadcrumb, the Kymographs button or Show kymograph with unsaved edits asks whether to save first.',
        zoomPan:
          'Zoom at the mouse pointer, pan with a drag, and fit the image with R or 0. Outlines, points and their highlight keep the same size on screen from 0.7× zoom up; further out, outlines get thinner so they do not cover a large image shown small. You can pan until any edge of the image reaches the centre of the view, at any zoom.',
        polygonManagement:
          'A shape list with multi-select, hide and show, rename and delete.',
        keyboardShortcuts:
          'Full keyboard control — press H or ? for the in-app list.',
        realTimeFeedback:
          'Per-mode instructions on the canvas and a live count of shapes and vertices.',
      },
      shortcuts: 'Keyboard shortcuts',
      shortcutCategories: {
        modes: 'Modes',
        actions: 'Actions',
        view: 'View',
      },
      shortcutsList: {
        v: 'View mode',
        e: 'Edit vertices',
        a: 'Add points',
        n: 'Create polygon',
        p: 'Create polyline',
        s: 'Slice',
        d: 'Delete polygon',
        x: 'Eraser (microtubule projects)',
        brackets: 'Eraser radius smaller / larger',
        tab: 'Cycle through the modes',
        ctrlZ: 'Undo',
        ctrlY: 'Redo',
        ctrlS: 'Save',
        delete: 'Delete the selected shape',
        enter: 'Finish the polyline being drawn',
        escape: 'Cancel and return to View',
        zoom: 'Zoom in and out',
        reset: 'Fit the image to the view',
        pan: 'Hold and drag to pan in any mode',
        help: 'Show the shortcut list',
      },
      workingWithPolygons: 'Working with shapes',
      polygonSteps: {
        step1: 'Click a shape to select it',
        step2: 'Switch to the mode that matches what you want to change',
        step3: 'Make the change with the mouse',
        step4:
          'Use the list on the right to hide, rename, multi-select or delete shapes',
        step5: 'Press Ctrl+S to save',
      },
      saveNote: 'There is no continuous autosave.',
      saveNoteText:
        'Your work is saved only when you press Save or Ctrl+S, or choose “Save and leave” when a breadcrumb, the Kymographs button or Show kymograph asks. Moving to another frame or image does not save — the current frame’s unsaved edits are discarded. If the frame changed on the server after you opened it (a tracking run finished, or someone else saved it), the save is refused and a reload is offered: saving over it could delete tracked microtubules on the other frames. On a video, deleting a tracked shape and saving removes it from every frame.',
      typeSpecific: 'What changes with the project type',
      typeSpecificList: {
        microtubules:
          'Microtubules: an instance panel with stable per-track colours, your own type labels, whole-track assignment, propagation to the following frames or to other images of the project, delete-track, and a Kymographs button that opens the kymograph editor.',
        sperm:
          'Sperm: an instance panel where you pick the active cell and part before drawing, plus reassignment from the right-click menu.',
        disintegration:
          'Disintegrated spheroids: the dense core is drawn green. The outside-core fraction and the Disintegration Index are computed at export time.',
      },
    },

    kymographs: {
      title: 'Kymograph editor',
      description:
        'Every tracked microtubule (one trackId) has one kymograph: one row for every frame of the video, sampled along the microtubule. In the kymograph editor you correct what KymoButler detected, draw what it missed and save the result; the export then measures what you saved.',
      opening: 'Opening it',
      openingList: {
        projectPage:
          'From the project page: switch to Kymographs and click a card.',
        videoEditor:
          'From the video editor (video mode, microtubule project): the Kymographs button opens the selected microtubule when it is tracked, otherwise the first one. Video editor in the kymograph editor goes back to the frame of the row you last pointed at, otherwise to the microtubule’s first frame.',
        contextMenu: 'Right-click a polyline and choose Show kymograph.',
        untracked:
          'A polyline without a track opens read-only: you can view its kymograph and its detection, but its trajectories cannot be saved. If it has a track by the time the editor opens, the editor opens that track instead.',
        precomputed:
          'Kymographs are computed in the background once a video is tracked, so a microtubule usually opens with its kymograph at once. When it is not ready yet, the editor shows the microtubule’s thumbnail, enlarged, with Computing kymograph… until the full kymograph arrives. At Line width 1, the default, the microtubules just before and after the one open are loaded ahead, so previous / next shows them at once.',
      },
      editing: 'Editing trajectories',
      editingList: {
        tools:
          'Tools are on the rail at the left of the kymograph, as in the video editor: V selects, P draws (click to add points, double-click or Enter to finish, Esc to cancel; start on an end of the selected trajectory to extend it from there), S splits a trajectory as Slice does in the video editor (click the trajectory, then two points of a line across it; Esc steps back), J merges two trajectories, D deletes the trajectory you click. Tab and Shift+Tab walk the tools while the focus is on the page, the kymograph or the rail (elsewhere Tab moves the focus as usual), and do nothing in the middle of drawing, merging or cutting; clicking the active tool again goes back to Select. (Until December 2026 D drew and M merged.)',
        vertices:
          'Drag a vertex of the selected trajectory to move it and right-click it to delete it; Shift-click a segment of the selected trajectory to insert one.',
        firstEdit:
          'The first edit of a detected trajectory turns it into anchor points (Ramer–Douglas–Peucker, 0.5 column tolerance) and marks it edited (long dashes); a trajectory you draw is manual (short dashes); detected trajectories stay solid.',
        rules:
          'Along a trajectory every point is on a later frame than the one before it, points stay on the kymograph, and a trajectory keeps at least 2 points.',
        splitMerge:
          'Merge joins two trajectories at the points you click, in either order: the earlier one up to its point, then the later one from its point on, so no frame ever holds two points.',
        redetect:
          'Re-detect replaces every trajectory after a confirmation, as one step you can undo. Min. intensity in the editor applies only when you Re-detect.',
        metrics:
          'The table measures your trajectories with the same code as detected ones (2.5-frame smoothing, a pause is at most 0.10 columns per frame, a run lasts at least 6 frames) after filling every frame between your points by linear interpolation. It uses the editor’s line width, reduction and intensity width. Velocity CSV downloads these numbers; while the table says Updating… it is greyed out until your trajectories have been measured again. The Edge column shows ← → ↔ when a trajectory reaches the left or right end of the kymograph and ↑ ↓ ↕ when it reaches the first or last frame (within 5 frames): its run is then cut short by the field of view or by the recording.',
        display:
          'Display, in the sidebar, works as in the video editor: Smooth image, a histogram with Auto, Min and Max, Brightness, Contrast and Reset. The kymograph is drawn in your browser from its raw intensities, in the channel’s colour. This browser remembers Min, Max, Brightness and Contrast per user, video and channel, apart from the video editor’s, and Smooth image for every kymograph; until you change them, Min and Max span the kymograph’s intensities from the dimmest to the brightest, as in the video editor. If the server sends no raw intensities, Min and Max are not offered and Brightness, Contrast and Smooth image act on the server’s image.',
        hide: 'The eye on the rail and in the Trajectories section (key T) hides the trajectories so that you see the kymograph under them; the bands of changed frames stay. Choosing a tool shows them again; Delete, Undo and Redo wait while they are hidden, since they would change lines you cannot see. This browser remembers the choice.',
      },
      shortcutGroups: {
        tools: 'Tools',
        actions: 'Editing',
        view: 'View',
        navigation: 'Navigation',
      },
      shortcutsList: {
        select: 'Select',
        draw: 'Draw or extend a trajectory',
        split: 'Split',
        merge: 'Merge',
        deleteTrajectory: 'Delete the selected trajectory',
        undo: 'Undo',
        redo: 'Redo',
        save: 'Save',
        finish: 'Finish drawing',
        cancel: 'Cancel drawing, merging or cutting',
        deleteTool: 'Delete tool',
        cycleTools: 'Next / previous tool',
        zoom: 'Zoom in / out, fit',
        toggleTrajectories: 'Show or hide the trajectories',
        help: 'Keyboard shortcuts',
        prevNext: 'Previous / next microtubule',
      },
      saving: 'Saving and sharing',
      savingList: {
        perChannel:
          'Trajectories are saved per video, microtubule and channel.',
        shared:
          'A saved set belongs to the project: the owner and every collaborator who accepted the share see and edit the same set.',
        inFlight:
          'A save stores the state you saved. An edit or undo made while it runs stays unsaved, and a second save waits for the first.',
        conflict:
          'If someone else saved the same kymograph after you opened it, or the microtubule changed in the video, your save or Accept is refused and you are offered a reload; nothing is overwritten.',
        unsaved:
          'Switching microtubule, channel or page with unsaved edits asks first: Save and continue, Discard changes or Cancel; closing the tab asks too, also while a save has not reached the server yet.',
        revert:
          'Revert to automatic deletes the saved set; the kymograph goes back to automatic detection.',
      },
      reviewNote: 'When the segmentation changes',
      reviewNoteText:
        'Every tracking run gives every microtubule a new trackId, and a run can repeat itself later; each time, saved edits follow the microtubule whose polylines are identical in at least 90% of the frames. If its geometry changed on some frames (frames where it was absent count too), the set is marked Needs review, the changed frames are highlighted and the columns are rescaled when its length changed; Accept (or saving) confirms it. Without a match the edits move to Orphaned edits, where you attach them to a microtubule or delete them. If their microtubule comes back later (its polylines restored), it cannot be saved on that channel until you attach them to it or delete them. While the video is being segmented or tracked, edits whose microtubule is gone for the moment are listed there too: they can be attached only once that has finished, and usually find their microtubule again by themselves. Edits listed under Orphaned edits are never exported.',
      projectPage: 'Kymographs on the project page',
      projectPageText:
        'Microtubule projects with at least one tracked video show a Frames / Kymographs switch. The choice is kept in the address and remembered per project in this browser. Each video has a section with its frame, microtubule, edited and needs-review counts and one card per microtubule, 30 at a time (Show more adds the next 30); the channel is chosen once for the whole project. The microtubules of a video are loaded when its section comes near the screen, one video at a time; until then grey placeholder cards hold its place. Thumbnails are rendered in the background the first time they are needed and appear without a reload; saved trajectories are drawn on them.',
      export: 'Export',
      exportList: {
        allTracks:
          'The export includes every tracked microtubule, up to 300 per video (untracked videos: the polylines of the first frame that has any, up to 60).',
        savedSets:
          'A saved set (also one that needs review) is exported as saved; the 0.01 µm/s velocity cut-off and the intensity floor apply only to automatic detection. Orphaned edits are not exported, and neither are edits whose microtubule is not in the current segmentation (a video that is being segmented or tracked again).',
        retrack:
          'If a video is re-tracked while the export runs, the microtubules that changed identity are missing from it, saved edits included: export again.',
        measurement:
          'The export measures every trajectory, saved or detected, at intensity width 5 with the dialog’s line width and reduction; the editor’s table uses the editor’s settings.',
        setChannels:
          'A channel exported only because a set was saved on it lists only the microtubules that have a set there.',
        columns:
          'New columns: trackId, source (auto, edited, manual) and set_status (auto, saved, needs_review); start_frame and end_frame are real frame numbers counted from 0.',
        frameSelection:
          'For tracked videos a frame selection only decides which videos are exported; their kymographs always use every frame. Intensity profiles keep the selection.',
        snr: 'SNR is now read along each trajectory at its own sub-pixel column, for detected and saved trajectories alike, so it is not comparable with exports made before this change.',
      },
    },

    // Export
    exportFeatures: {
      title: 'Export',
      description:
        'Exports run in the background and download themselves when finished. One export at a time per user; the result is a single ZIP.',
      trackingWait:
        'Microtubule and filopodia videos are tracked across frames once their last frame is segmented, which takes minutes for a long video. Once any of its frames has been segmented, an export that covers the video waits until its tracking has finished, and its progress line says so; after two hours it stops and asks you to export again. The project page lists these videos while they wait. A video whose tracking failed is exported without track IDs (and, for microtubules, growth rates), and the export says so.',
      packageContents: 'What is in the package',
      contents: {
        originalImages: {
          title: 'Original images',
          description: 'The files you uploaded, unchanged.',
        },
        visualizations: {
          title: 'Visualizations',
          description:
            'Rendered overlays with numbered shapes, in colours, line widths and transparency you choose.',
        },
        annotations: {
          title: 'Annotations',
          description:
            'Machine-readable geometry in the formats you tick — and, for microtubule projects, ImageJ and CVAT files that are always included.',
        },
        metrics: {
          title: 'Metrics',
          description:
            'A workbook whose sheets depend on the project type, as XLSX, CSV or JSON.',
        },
      },
      annotationFormats: 'Annotation formats',
      formats: {
        coco: 'COCO: the standard format for detection frameworks. Polygons with holes are exported as run-length masks.',
        yolo: 'YOLO: bounding boxes, with the polygon on a comment line. Open polylines cannot be represented and are skipped.',
        json: 'Custom JSON: full coordinates and metadata, including per-cell grouping for sperm projects.',
        imagej:
          'ImageJ RoiSet: a ZIP that opens straight into Fiji’s ROI Manager, one ROI per filament per slice, coloured by class or track. Microtubule projects only, always included.',
        cvat: 'CVAT 1.1: polylines with their track identity as an attribute. Microtubule projects only, always included.',
      },
      calculatedMetrics: 'Metrics by project type',
      metricsDescription:
        'The workbook you get depends on what you are measuring:',
      metricsTable: {
        projectType: 'Project type',
        sheet: 'Sheet and contents',
        spheroid:
          'Polygon Metrics + Summary — area, perimeter, circularity, Feret diameters, solidity and more, one row per shape',
        spheroidInvasive:
          'Image Metrics — one row per image with the outside-core fraction, the Disintegration Index, core and invasion areas, and the dispersion panel',
        wound:
          'Polygon Metrics + Summary + WoundTimeSeries — the closure curve, with the chart embedded',
        sperm:
          'Sperm Metrics — head, midpiece, tail and total length, one row per cell. Each image is converted by its own pixel size (shown in the Pixel Size column): the one in an Olympus cellSens JPEG or TIFF is read at upload, and the value entered at export covers images without one',
        microtubules:
          'Microtubule Metrics + Channel Totals + Track Growth — length, per-channel intensity and, in videos, the change since the previous observation of the same microtubule (px/frame and µm/min), one row per frame, filament and channel; Track Growth gives each tracked microtubule its growth rate, a line fitted to its length over time (µm/min, with R² and a robust estimate)',
        microcapsule:
          'Microcapsule Metrics + Summary — one row per complete capsule; border-cut capsules are excluded',
        neurite:
          'neurite_metrics — Neurites (one row per primary neurite) and Somas (one row per cell body, with a developmental stage), both of which need a pixel size; Intensity (soma and neurite intensity on every channel in raw camera counts, one row per frame, channel and class — no pixel size needed; a plain PNG or JPG counts as one channel named image); and a README sheet',
      },
      scaleTitle: 'Pixel size and units',
      scaleText:
        'Enter a pixel size in micrometres per pixel and every length and area is converted for you. The field is filled in automatically from the file’s own calibration when it has one. Without a usable value the export falls back to pixels, so check the units in the column headers.',
      howToExport: 'How to export',
      exportSteps: {
        step1: 'Open the project and click Export',
        step2: 'Choose which images to include, or all of them',
        step3:
          'Set the pixel size if you want micrometres, and pick your visualization colours',
        step4: 'Tick the annotation and metrics formats you need',
        step5: 'Start the export and let it run — progress is shown live',
        step6: 'The ZIP downloads itself when it is finished',
      },
      exportNote: 'A failed stage does not fail the export.',
      exportNoteText:
        'Optional stages degrade to a warning and the rest of the package is still produced. For microtubule intensity a degraded run is also recorded in the package itself, in metrics_status.json and at the top of the metrics guide — so check those before relying on a sheet.',
      flatFieldNote: 'Intensities corrected for uneven illumination',
      flatFieldNoteText:
        'When a video was corrected for uneven illumination at upload, every intensity in Microtubule Metrics and in the kymograph sheets, backgrounds included, is measured in the corrected pictures, the ones the editor shows. The column flatFieldProfile (flat_field_profile in the kymograph sheets) names the profile used and is empty where nothing was corrected. Do not divide by the illumination again. The column relativeIllumination of Microtubule Metrics says how much light each microtubule got (1 = the average of the frame). Corrected intensities stay too low at the dark edge of the field, so leave out rows below 0.85 before comparing them. That limit comes from five sessions on one microscope: check that your conclusion does not depend on its exact value.',
    },

    // Automated Essays
    automatedEssays: {
      title: 'Automated Essays',
      description:
        'A batch microtubule assay that lives outside the project system. Upload a folder of Nikon ND2 well recordings and get one row per filament back: length, intensity along it, and its local background.',
      howTo: 'Running a batch',
      steps: {
        step1: 'Open Automated Essays from the menu under your profile picture',
        step2:
          'Drag the folder of .nd2 files onto the page, or use the Select folder button',
        channels:
          'If the folder raises questions about its channels, a dialog asks them right after the upload; nothing runs until you answer. A folder that asks nothing starts at once. When the server cannot read the channels yet, the job’s card says so, and the run starts by itself, or the card offers its questions, once it can',
        step3:
          'Wait — jobs run one at a time and the list refreshes itself while anything is running',
        step4:
          'Download the ZIP, or use Run again to reprocess the same files without uploading them a second time. Run again reads the folder first, with the answers the job already has; it runs at once when nothing more is asked, and otherwise asks on the job’s card, saying why when the earlier answers no longer fit',
      },
      results: 'What you get back',
      resultsList: {
        csv: 'results.csv — one row per microtubule of the main channel, with its length, the intensity along it and its background. When the fluorescence channel is a short time series, each microtubule has one row per frame (column tirf_frame). Columns 34–36 name the channel the intensities were read from, its solution channel and the file of that channel',
        failures:
          'failures.csv — every well or position that could not be produced, and why. It is always written, even when empty',
        focus:
          'focus_qc.csv — one row per position with an out-of-focus score for the segmented and the measured channel. results.csv carries the same verdict per filament',
        overlays:
          'Overlay images per position: one checking the segmentation against its own input, and one per measured channel checking the measured band against the signal',
        annotations:
          'A JSON file per position with the traced centerlines and their lengths',
        perChannel:
          'results_<KEY>.csv — one more table for every further measured channel, for example results_TIRF_640.csv for TIRF 640, with the same rows in the same order as results.csv. Each channel is read along the same traced filaments and takes the solution channel of its own wavelength; focus_qc_<KEY>.csv holds its focus scores',
        wells:
          'wells.csv — one row per recording of each well: its files, positions and frames, a channel it lacks, and why it was not measured when it was not',
        runSettings:
          'run_settings.json — what decided the run: the role of each channel and who set it, which table holds which channel, and every notice shown on the card',
      },
      focusNote: 'The out-of-focus flag is advisory — nothing is discarded.',
      focusNoteText:
        'It measures how much of a frame is occupied by structure standing clear of the noise, so a densely covered field can still pass while defocused; it errs towards keeping data, not towards throwing it away. Its thresholds were fitted on one acquisition, so a different exposure or camera is reported as out_of_calibration in the reason column — that is a note about the threshold, not about your frame.',
      channelNote: 'IRM is segmented, fluorescence is measured.',
      channelNoteText:
        'The model was trained on IRM, so the filaments are traced there and every fluorescence channel is read along those traces. What a channel is for comes from its name, checked against the optical configuration and light path of the microscope; the order of channels and files decides nothing. When that does not settle everything, the page asks right after the upload, before anything runs: the role of a channel (a name such as New, or TIRF 488 recorded on the IRM light path), which channel goes into results.csv, which solution channel belongs to a measured channel, which recording of a well recorded twice counts, and whether a well that lacks a channel is measured. Where a run has a default of its own (the lowest wavelength for results.csv, no solution channel), it is preselected and marked as a suggestion. The answers are kept with the job and every rerun uses them as long as the folder still takes them; Answer later keeps the job waiting. A well without its IRM channel or without the main channel can only be left out, since nothing of it could be measured: the page offers only that, and the card of the run names every well an answer left out. A run nobody asked, such as one whose upload options named the channels, reports such a well as not measured rather than segmenting it from something else. A well may be one file holding every channel, or one file per channel — those are paired by the well name in the file names.',
      mainChannelNote:
        'With several fluorescence channels, you choose the one in results.csv.',
      mainChannelNoteText:
        'Every fluorescence channel is measured, each into its own table. results.csv, the table existing scripts read, holds the channel you choose after the upload; the lowest wavelength (TIRF 488 before TIRF 640) is preselected, and the run card says which channel it is. A measured channel gets a solution channel of another wavelength only by your answer: when the folder has solution channels but none of its wavelength, the page asks which one belongs to it, none suggested. Without one its solution column stays empty, and the card says so.',
      retentionNote: 'Uploads are cleaned up, results are not.',
      retentionNoteText:
        'Input files are kept for 30 days after every run, so any run can be repeated without uploading again. A run keeps them until you delete it when it left a recorded channel unmeasured, stopped because a channel has no role, or did not measure a well, whatever the reason. The result stays until you delete the job. A job waiting for answers about its channels keeps its files for the same 30 days, counted from the upload or the last answer; left unanswered, it expires and the folder has to be uploaded again.',
      flatFieldNote: 'Uneven illumination is corrected by default.',
      flatFieldNoteText:
        'A TIRF field is dimmer at its edges, so the run measures the illumination from its own solution channel and divides signal_minus_background and net_mean_intensity by it; column flat_field_profile names the profile, and every other column stays raw. A channel without a usable solution channel is left uncorrected and the run card says so. Turn off Correct uneven illumination on the upload page to get plain differences; Run again keeps the choice.',
    },

    // Segmenter
    segmenter: {
      title: 'Segmenter',
      description:
        'A standalone polygon annotation tool with its own datasets and class palette, separate from projects and from the segmentation editor.',
      features: {
        datasets:
          'Create datasets and upload still images into them; they are private to you.',
        classes:
          'Define your own classes with names and colours. Deleting a class keeps its polygons and simply unassigns them.',
        polygons:
          'Draw, edit and delete closed polygons and assign each a class. Overlapping polygons are fully supported.',
        saving:
          'Saving is explicit — the Save button or Ctrl+S — and is blocked if the existing annotation failed to load, so an empty canvas can never overwrite real work.',
      },
      scopeNote: 'Manual annotation only, for now.',
      scopeNoteText:
        'The Segmenter has no machine learning in it yet: no pre-labelling, no active learning and no export. It is reachable by URL at /segmenter.',
    },

    // Sharing
    sharedProjects: {
      title: 'Sharing and collaboration',
      description:
        'Share a project with colleagues by email or by link. Recipients see it in their own dashboard once they accept.',
      sharingFeatures: 'What sharing gives them',
      features: {
        collaborative:
          'Collaborative access: a collaborator can view, edit annotations, run segmentation, export, and mark the project reviewed — but not rename it, change its type, or change its segmentation model, which stay with the owner',
        emailInvite:
          'Email invitations: the share works whether or not the email arrives, since delivery can take several minutes',
        linkShare:
          'Link shares: a link that binds to whoever accepts it, optionally with an expiry',
        revokeAccess: 'Revocable at any time, taking effect immediately',
        multipleCollaborators:
          'Any number of collaborators, each filing the project in their own folders',
      },
      howToShare: 'How to share',
      shareSteps: {
        step1: 'Open the project you want to share',
        step2: 'Click Share in the project toolbar',
        step3: 'Enter your collaborator’s email address, or create a link',
        step4: 'Send the invitation',
        step5:
          'Manage or revoke shares from the same dialog, where each one shows its status',
      },
      permissionsNote: 'Sharing is collaborative, not read-only.',
      permissionsNoteText:
        'Collaborators can change annotations, and on a video their edits carry the same cross-frame consequences as yours. Only the owner can rename a project, change its type, share it further or delete it.',
    },

    // Public API
    publicApi: {
      title: 'Public API',
      intro:
        'Everything the models do in the app is also available to scripts and other programs through a versioned HTTP API. You send one image and get the segmentation back in the format you choose. Nothing is stored: no project is created, and the image is discarded once the response is sent.',
      keyHeading: 'Get a key',
      keyStep1: 'Open Settings → API.',
      keyStep2: 'Name the key, optionally give it an expiry, and create it.',
      keyStep3:
        'Copy it straight away. Only a hash of the key is stored, so it cannot be shown again.',
      keyNoteLabel: 'Keep the key out of URLs',
      keyNoteText:
        'Send the key only in the Authorization header. A key placed in a URL is refused, and you should revoke it, because URLs end up in logs.',
      requestHeading: 'Your first request',
      requestText: 'List the models, then segment an image:',
      formatsHeading: 'Output formats',
      formatsText: 'Choose one with the output_format field:',
      formatCol: 'Format',
      formatWhatCol: 'What you get',
      formatJson:
        'The objects as JSON: polygons with their holes, or polylines, in image pixels. The default.',
      formatCoco: 'COCO instance annotations.',
      formatMask:
        'A 16-bit label image: every object has its own pixel value and 0 is background.',
      formatImagej: 'A RoiSet.zip for ImageJ / Fiji.',
      formatYolo: 'YOLO segmentation labels in a zip. Polygon models only.',
      modelsHeading: 'Models and their parameters',
      modelsText:
        'All thirteen models are available. Not every model reads every parameter: threshold and detect_holes apply to some models and are refused for the others, so ask GET /api/v1/models what each one accepts and returns.',
      depthNoteLabel: '16-bit images',
      depthNoteText:
        'The microtubule model and both neurite/soma models use a 16-bit image at full depth. For every other model a 16-bit image is first stretched to 8 bits, and the response says so in a warning.',
      jobsHeading: 'Larger images and batches',
      jobsText:
        "A request to /segment holds the connection until the model has finished. For an image above 4096 × 4096 pixels, or for many images, create a job with POST /api/v1/jobs: the upload returns at once, you poll the job, and you fetch each image's result when it is ready — choosing the output format then. A job takes up to 20 images of up to 8192 × 8192 pixels (4096 × 4096 for the spheroid_disintegration model), and its results are kept for 24 hours.",
      limitsHeading: 'Limits',
      limit1: 'Images up to 4096 × 4096 pixels and 64 MiB.',
      limit2: '120 requests per minute and 2 running segmentations per key.',
      limit3:
        'One image per request. Videos, ND2 files and tracking are available in the app only.',
      referenceHeading: 'Full reference',
      referenceText:
        'Every field, error and example is in the interactive reference; the OpenAPI document describes the same contract for code generators.',
      referenceDocs: 'Interactive reference',
      referenceOpenApi: 'OpenAPI document',
    },

    // Troubleshooting
    troubleshooting: {
      title: 'Troubleshooting',
      description:
        'The problems people actually run into, and what causes them.',
      table: {
        symptom: 'Symptom',
        cause: 'Cause and fix',
      },
      items: {
        uploadRejected: {
          symptom: 'A file is rejected before the upload starts',
          cause:
            'Still images are capped at 20 MB. A larger TIFF is treated as a stack instead and gets the 100 GB limit — except a single-page colour TIFF, which stays an image (up to 512 MB). Channel names longer than 64 characters are refused outright — re-export with shorter labels.',
        },
        darkFrames: {
          symptom: 'Frames look almost black',
          cause:
            'High-bit-depth data needs windowing. Use the Min and Max sliders for that channel; each channel has its own window.',
        },
        noDetections: {
          symptom: 'The model finds very little',
          cause:
            'Check contrast and the project type first — the threshold is not adjustable anywhere, each model applies the cut it was validated with. If the project type offers a choice of model, a more accurate one may help; if detections follow nothing in the image, the wrong channel is being segmented.',
        },
        wrongChannel: {
          symptom:
            'Plenty of shapes, but they do not follow anything in the image',
          cause:
            'The wrong channel is being segmented. Set the segmentation source explicitly in the channel list; the microtubule model only works on IRM.',
        },
        colorsChange: {
          symptom: 'Object colours change between frames',
          cause:
            'Cross-frame tracking has not completed for that container. Colours follow the track identity, so an untracked frame gets new ones.',
        },
        exportSlow: {
          symptom: 'An export sits at 95 %',
          cause:
            'That is the compression stage. On a large project, especially with kymographs, it genuinely takes a while.',
        },
        lostEdits: {
          symptom: 'Edits disappeared',
          cause:
            'Moving to another frame or image does not save, and resegmenting replaces the frame’s segmentation. Press Ctrl+S before you move on. If a save was refused because the frame changed on the server, reload the frame and redo the edit.',
        },
      },
      helpNote: 'Still stuck?',
      helpNoteText:
        'Use the feedback button to send a bug report or a feature request — it reaches the maintainers directly.',
    },

    // Footer navigation
    footer: {
      backToHome: 'Back to Home',
      backToTop: 'Back to Top',
    },
  },
  legal: {
    terms: {
      title: 'Terms of Service',
      lastUpdated: 'Last updated: January 2025',
      disclaimer:
        'By using SpheroSeg, you agree to these terms. Please read them carefully.',
      sections: {
        acceptance: {
          title: '1. Acceptance of Terms',
          content:
            'By accessing or using SpheroSeg ("the Service"), you agree to be bound by these Terms of Service ("Terms") and all applicable laws and regulations. If you do not agree with any of these terms, you are prohibited from using this service. These Terms constitute a legally binding agreement between you and SpheroSeg.',
        },
        useLicense: {
          title: '2. Use License and Permitted Use',
          content: 'Permission is granted to use SpheroSeg for:',
          permittedUses: [
            'Personal, non-commercial research purposes',
            'Academic and educational research',
            'Scientific publications and studies',
            'Biomedical research and analysis',
          ],
          licenseNote:
            'This is the grant of a license, not a transfer of title. You may not use the service for commercial purposes without explicit written consent.',
        },
        dataUsage: {
          title: '3. Data Usage and Machine Learning',
          importantTitle: 'Important: Use of Your Data',
          importantContent:
            'By uploading images and data to SpheroSeg, you consent to us using this data to improve and train our machine learning models for better segmentation accuracy.',
          ownershipTitle: 'Data ownership:',
          ownershipContent:
            'You retain ownership of all data you upload to SpheroSeg. However, by using our service, you grant us permission to:',
          permissions: [
            'Process your images for segmentation analysis',
            'Use uploaded data (in anonymized form) to improve our ML algorithms',
            'Enhance model accuracy through continuous learning',
            'Develop new features and segmentation capabilities',
          ],
          protectionNote:
            'All data used for ML training is anonymized and stripped of identifying information. We do not share your raw data with third parties without explicit consent.',
        },
        userResponsibilities: {
          title: '4. User Responsibilities',
          content: 'You agree to:',
          responsibilities: [
            'Use the service only for lawful purposes',
            'Respect intellectual property rights',
            'Not attempt to reverse engineer or compromise the service',
            'Provide accurate information when creating an account',
            'Maintain the security of your account credentials',
          ],
        },
        serviceAvailability: {
          title: '5. Service Availability and Limitations',
          content:
            'While we strive to maintain continuous service availability, SpheroSeg is provided "as is" without warranties of any kind. We do not guarantee uninterrupted access, and the service may be subject to maintenance, updates, or temporary unavailability.',
        },
        limitationLiability: {
          title: '6. Limitation of Liability',
          content:
            'In no event shall SpheroSeg, its developers, or affiliates be liable for any indirect, incidental, special, consequential, or punitive damages, including but not limited to loss of data, profits, or business opportunities, arising out of your use of the service.',
        },
        privacy: {
          title: '7. Privacy and Data Protection',
          content:
            'Your privacy is important to us. Please review our Privacy Policy, which governs how we collect, use, and protect your personal information and research data.',
        },
        changes: {
          title: '8. Changes to Terms',
          content:
            'We reserve the right to modify these Terms at any time. Changes will be effective immediately upon posting. Your continued use of the service constitutes acceptance of modified Terms.',
        },
        termination: {
          title: '9. Termination',
          content:
            'Either party may terminate this agreement at any time. Upon termination, your right to access the service will cease immediately, though these Terms will remain in effect regarding prior use.',
        },
        governingLaw: {
          title: '10. Governing Law',
          content:
            'These Terms are governed by and construed in accordance with applicable laws. Any disputes shall be resolved through binding arbitration or in courts of competent jurisdiction.',
        },
      },
      contact: {
        title: 'Contact Information:',
        content:
          'If you have questions about these Terms, please contact us at prusek@utia.cas.cz',
      },
      navigation: {
        backToHome: 'Back to Home',
        privacyPolicy: 'Privacy Policy',
      },
    },
    privacy: {
      title: 'Privacy Policy',
      lastUpdated: 'Last updated: January 2025',
      disclaimer:
        'Your privacy is important to us. This policy explains how we collect, use, and protect your data.',
      sections: {
        introduction: {
          title: '1. Introduction',
          content:
            'This Privacy Policy explains how SpheroSeg ("we", "us", "our") collects, uses, protects, and shares your information when you use our platform for microscopy segmentation and analysis. By using our service, you consent to the data practices described in this policy.',
        },
        informationCollected: {
          title: '2. Information We Collect',
          content:
            'We collect information you provide directly to us when you create an account, upload images, create projects, and interact with our services.',
          personalInfo: {
            title: '2.1 Personal Information',
            items: [
              'Name and email address',
              'Institution or organization affiliation',
              'Account credentials and preferences',
              'Contact information for support requests',
            ],
          },
          researchData: {
            title: '2.2 Research Data and Images',
            ownershipTitle: 'Your Research Data',
            ownershipContent:
              'You retain full ownership of all images and research data you upload to SpheroSeg. We never claim ownership of your content.',
            items: [
              'Images you upload for analysis',
              'Project metadata and settings',
              'Segmentation results and annotations',
              'Analysis parameters and custom configurations',
            ],
          },
          usageInfo: {
            title: '2.3 Usage Information',
            items: [
              'Log data and access timestamps',
              'Device information and browser type',
              'Usage patterns and feature interactions',
              'Performance metrics and error reports',
            ],
          },
        },
        mlTraining: {
          title: '3. Machine Learning and Data Improvement',
          importantTitle: 'Important: Use of Your Data for AI Training',
          importantIntro:
            'To continuously improve our segmentation algorithms, we may use uploaded images and data to train and enhance our machine learning models.',
          controlTitle: 'You have full control over your data:',
          controlContent:
            'During account creation, you can choose whether to allow your data to be used for ML training. You can change these preferences at any time.',
          manageTitle: 'To manage your consent:',
          manageContent:
            'Go to Settings → Privacy tab in your dashboard. There you can enable or disable ML training consent and choose specific purposes (algorithm improvement, feature development) for which your data may be used.',
          howWeUse: {
            title: 'How We Use Your Data for ML:',
            items: [
              'Model Training: Images are used to train segmentation algorithms for better accuracy',
              'Algorithm Enhancement: Your segmentation corrections help improve automated detection',
              'Feature Development: Usage patterns guide development of new analysis tools',
              'Quality Assurance: Data helps validate and test new model versions',
            ],
          },
          protection: {
            title: 'Data Protection in ML Training:',
            items: [
              'Anonymization: All data is anonymized before use in ML training',
              'Metadata Removal: Personal and institutional identifying information is stripped',
              'Secure Processing: Training occurs in secure, isolated environments',
              'No Raw Distribution: Your original images are never shared with third parties',
            ],
          },
        },
        howWeUse: {
          title: '4. How We Use Your Information',
          content: 'We use collected information to:',
          purposes: [
            'Provide and maintain segmentation services',
            'Process your images and generate analysis results',
            'Improve our algorithms and develop new features',
            'Communicate with you about your account and updates',
            'Provide technical support and troubleshooting',
            'Comply with legal obligations and protect our rights',
          ],
        },
        dataSecurity: {
          title: '5. Data Security and Protection',
          content: 'We implement robust security measures including:',
          measures: [
            'Encryption of data in transit and at rest',
            'Regular security audits and vulnerability assessments',
            'Access controls and authentication systems',
            'Secure backup and disaster recovery procedures',
            'Employee security training and access limitations',
          ],
        },
        dataSharing: {
          title: '6. Data Sharing and Third Parties',
          noSaleStatement:
            'We do not sell your personal information or research data.',
          sharingContent:
            'We may share information only in these limited circumstances:',
          circumstances: [
            'With your explicit consent',
            'To comply with legal obligations or court orders',
            'With trusted service providers who help operate our platform (under strict confidentiality agreements)',
            'To protect our rights, safety, or property',
            'In anonymized, aggregated form for research publications (with your consent)',
          ],
        },
        privacyRights: {
          title: '7. Your Privacy Rights and Choices',
          content: 'You have the right to:',
          rights: [
            'Access: Request copies of your personal data and research content',
            'Rectification: Update or correct inaccurate information',
            'Deletion: Request deletion of your account and associated data',
            'Portability: Export your data in a machine-readable format',
            'Opt-out: Request exclusion from ML training. Note: This may limit the following features: automated segmentation accuracy, personalized model recommendations, adaptive threshold suggestions, batch processing optimizations, and future AI-powered enhancements. Contact support for specific impacts on your account.',
            'Restriction: Limit how we process your information',
          ],
          contactNote:
            'To exercise these rights, contact us at prusek@utia.cas.cz. We will respond within 30 days.',
        },
        dataRetention: {
          title: '8. Data Retention',
          content: 'We distinguish between personal data and ML training data:',
          categories: [
            'Personal/Account Data: All personal identifiers, profile information, account settings, and transaction history will be permanently deleted within 90 days of account closure.',
            'Research Data: Original images and project data linked to your account will be deleted within 90 days of account closure.',
            'ML Training Data: Data used for ML training is first anonymized/pseudonymized to remove all personal identifiers. This anonymized data may be retained indefinitely to preserve model improvements, unless you specifically opt out of ML training or request full deletion.',
            'Opt-out Options: You can request complete deletion of all data, including anonymized ML training data, by contacting prusek@utia.cas.cz. Processing time is typically 30 days.',
          ],
        },
        internationalTransfers: {
          title: '9. International Data Transfers',
          content:
            'Your data may be processed in countries other than your own. We ensure appropriate safeguards and protections are in place for international transfers, including standard contractual clauses and adequacy decisions.',
        },
        childrensPrivacy: {
          title: "10. Children's Privacy",
          content:
            'Our service is intended for researchers and is not directed at children under 16. We do not knowingly collect personal information from children under 16. If we discover such collection, we will delete the information promptly.',
        },
        policyChanges: {
          title: '11. Changes to This Policy',
          content:
            'We may update this Privacy Policy to reflect changes in our practices or legal requirements. We will notify you of material changes via email or prominent notice on our website. Continued use constitutes acceptance of updated terms.',
        },
        contact: {
          title: '12. Contact Information',
          dpo: 'Data Protection Officer: prusek@utia.cas.cz',
          general: 'General Inquiries: prusek@utia.cas.cz',
          postal: 'Postal Address:',
          address: {
            line1: 'ÚTIA AV ČR',
            line2: 'Pod Vodárenskou věží 4',
            line3: '182 08 Prague 8',
            line4: 'Czech Republic',
          },
        },
      },
      navigation: {
        backToHome: 'Back to Home',
        termsOfService: 'Terms of Service',
      },
    },
  },

  // WebSocket messages
  websocket: {
    reconnecting: 'Reconnecting to server...',
    reconnected: 'Connection to server restored',
    connected: 'Connected to real-time updates',
    disconnected: 'Disconnected from real-time updates',
  },

  // Context menu
  contextMenu: {
    propagateToImages: 'Propagate to other images…',
    propagateSelectedToImages: 'Propagate {{count}} selected to other images…',
    propagateSelectedTracks: 'Propagate selected microtubules ({{count}})',
    confirmPropagateSelected: 'Propagate {{count}} selected microtubules?',
    propagateSelectedDescription:
      'This overwrites the shape of {{count}} selected microtubules in all following frames of the video. This cannot be undone.',
    propagateTrack: 'Propagate to following frames',
    removeSomaAssignment: 'Remove from {{soma}}',
    confirmPropagateTrack: 'Propagate to following frames?',
    propagateTrackDescription:
      "This overwrites this microtubule's shape in all following frames of the video. This cannot be undone.",
    deleteTrack: 'Delete whole track',
    confirmDeleteTrack: 'Delete the whole microtubule track?',
    deleteTrackDescription:
      'This removes this microtubule from all {{count}} frames of the video. This cannot be undone.',
    deleteMicrotubule: 'Delete microtubule…',
    deleteSelected: 'Delete {{count}} microtubules…',
    confirmDeleteSelected: 'Delete {{count}} microtubules?',
    deleteSelectedDescription:
      'This removes all {{count}} selected microtubules. This cannot be undone.',
    confirmDeleteScopeSelected: 'Delete {{count}} microtubules?',
    confirmDeleteScope: 'Delete this microtubule?',
    deleteScopeDescription:
      'This microtubule is tracked across the video. Delete it from the current frame only, or from every frame? This cannot be undone.',
    deleteScopeSelectedDescription:
      'The selected microtubules are tracked across the video. Delete them from the current frame only, or from every frame? This cannot be undone.',
    deleteScopeThisFrame: 'This frame only',
    deleteScopeAllFrames: 'All frames',
    deleteScopeAllFramesCount: 'All {{count}} frames',
    editPolygon: 'Edit polygon',
    splitPolygon: 'Split polygon',
    deletePolygon: 'Delete polygon',
    confirmDeletePolygon: 'Are you sure you want to delete this polygon?',
    deletePolygonDescription:
      'This action is irreversible. The polygon will be permanently removed from the segmentation.',
    duplicateVertex: 'Duplicate vertex',
    deleteVertex: 'Delete vertex',
    editPolyline: 'Edit Polyline',
    deletePolyline: 'Delete Polyline',
  },

  // Metrics display
  metrics: {
    info: 'Metrics are evaluated only for external polygons. Areas of internal polygons (holes) are automatically subtracted from the corresponding external polygons.',
    area: 'Area',
    perimeter: 'Perimeter',
    equivalentDiameter: 'Equivalent Diameter',
    circularity: 'Circularity',
    feretMax: 'Feret Maximum',
    feretMin: 'Feret Minimum',
    compactness: 'Compactness',
    convexity: 'Convexity',
    solidity: 'Solidity',
    sphericity: 'Sphericity',
    feretAspectRatio: 'Feret Aspect Ratio',
    disintegrationIndex: 'Disintegration Index',
    wassersteinW1: 'Wasserstein W1',
    referenceMode: 'Reference Mode',
    totalSpheroidArea: 'Total Spheroid Area',
    coreArea: 'Core Area',
    invasionArea: 'Invasion Area',
    noPolygonsFound: 'No polygons found for analysis',
  },

  // Keyboard shortcuts
  keyboardShortcuts: {
    title: 'Keyboard Shortcuts',
    buttonLabel: 'Shortcuts',
    viewMode: 'View mode',
    editVertices: 'Edit vertices mode',
    addPoints: 'Add points mode',
    createPolygon: 'Create new polygon',
    sliceMode: 'Slice mode',
    deleteMode: 'Delete mode',
    holdToAutoAdd: 'Hold for automatic point addition',
    undo: 'Undo',
    redo: 'Redo',
    deleteSelected: 'Delete selected polygon',
    cancelOperation: 'Cancel current operation',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    resetView: 'Reset view',
    helperText:
      'These shortcuts work within the segmentation editor for faster and more convenient work.',
  },

  // Accessibility and screen reader labels
  accessibility: {
    // Navigation
    toggleSidebar: 'Toggle Sidebar',
    toggleMenu: 'Toggle menu',
    selectLanguage: 'Select language',
    selectTheme: 'Select theme',
    breadcrumb: 'breadcrumb',
    pagination: 'pagination',

    // Actions
    close: 'Close',
    more: 'More',

    // Pagination
    goToPreviousPage: 'Go to previous page',
    goToNextPage: 'Go to next page',
    previousPage: 'Previous',
    nextPage: 'Next',
    morePages: 'More pages',

    // Carousel
    previousSlide: 'Previous slide',
    nextSlide: 'Next slide',

    // View options
    gridView: 'Grid view',
    listView: 'List view',
  },

  // Footer section
  footer: {
    appName: 'SpheroSeg',
    description:
      'Microscopy segmentation and analysis platform for biomedical researchers — spheroids, wounds, sperm, microcapsules, microtubules and neurons, with AI-powered tools for every stage from image to measurement.',
    contact: 'Contact',
    institution: 'Institution',
    institutionName: 'ÚTIA AV ČR',
    address: 'Address',
    addressText: 'Pod Vodárenskou věží 4, 182 08 Prague 8',
    resources: 'Resources',
    documentation: 'Documentation',
    features: 'Features',
    tutorials: 'Tutorials',
    research: 'Research',
    legal: 'Legal',
    termsOfService: 'Terms of Service',
    privacyPolicy: 'Privacy Policy',
    contactUs: 'Contact Us',
    developedAt: 'Developed at',
    designBy: 'Design by',
  },

  // Project sharing
  sharing: {
    processingInvitation: 'Processing invitation...',
    share: 'Share',
    shared: 'Shared',
    shareProject: 'Share project',
    shareDescription:
      'Share project "{{title}}" with colleagues and collaborators',
    shareByEmail: 'Share by email',
    shareByLink: 'Share by link',
    emailAddress: 'Email address',
    enterEmailPlaceholder: 'Enter email address',
    sendInvitation: 'Send invitation',
    sending: 'Sending...',
    emailSent: 'Email invitation sent!',
    emailRequired: 'Email address is required',
    emailShareFailed: 'Failed to send email invitation',

    linkExpiry: 'Link expiry',
    neverExpires: 'Never expires',
    hours: 'hours',
    days: 'days',
    generateLink: 'Generate link',
    generating: 'Generating...',
    linkGenerated: 'Share link created!',
    linkCopied: 'Link copied to clipboard',
    linkCopyFailed: 'Failed to copy link',
    linkShareFailed: 'Failed to generate share link',

    emailInvitations: 'Email invitations',
    shareLinks: 'Share links',
    shareRevoked: 'Share has been revoked',
    acceptedUsers: 'Accepted users',
    pendingInvitations: 'Pending invitations',
    joinedViaLink: 'Joined via link',
    activeShareLinks: 'Active share links',
    joinedOn: 'Joined',
    sentOn: 'Sent',
    joinedViaLinkOn: 'Joined via link',
    resendInvitation: 'Resend invitation',
    invitationResent: 'Invitation resent successfully',
    resendFailed: 'Failed to resend invitation',
    revokeAccess: 'Revoke access',
    cancelInvitation: 'Cancel invitation',
    revokeShareFailed: 'Failed to revoke share',
    failedToLoadShares: 'Failed to load shares',

    status: {
      pending: 'Pending',
      accepted: 'Accepted',
      revoked: 'Revoked',
    },

    sharedWithYou: 'Shared with you',
    sharedBy: 'Shared by:',
    sharedProjects: 'Shared projects',
    noSharedProjects: 'No projects have been shared with you',
    removeFromShared: 'Remove from shared',
    acceptInvitation: 'Accept invitation',
    invitationAccepted:
      'Invitation accepted! The project has been added to your dashboard.',
    invitationExpired: 'This invitation has expired',
    invitationInvalid: 'Invalid invitation',
    loginToAccept: 'Please log in to accept this invitation',
    accepting: 'Accepting',
    redirectingToProject: 'Redirecting to project',
    invitedEmail: 'Invited email',
    loadingShare: 'Loading share information...',
    projectSharedBy: 'Project shared by',
    signInRequired: 'Sign in required',
    signInToAccept: 'Please sign in to accept this invitation',
    signInButton: 'Sign in',
    goToProject: 'Go to Project',
    backToHome: 'Back to Home',
    acceptFailed: 'Failed to accept invitation',
    differentEmail: 'This invitation is for a different email address',
  },
  error: 'Error',
  segmentationEditor: {
    reloadingSegmentation: 'Reloading segmentation...',
    loadingFrame: 'Loading frame...',
    segmenting: 'Segmenting...',
    waitingInQueue: 'Waiting in queue...',
    retryingLoad: 'Having trouble loading. Retrying...',
    error: {
      title: 'Segmentation Error',
      description:
        'An error occurred while loading segmentation data. This might be due to network issues or server problems.',
      errorDetails: 'Error Details',
      tryAgain: 'Try Again',
      unsavedChanges: 'Unsaved changes',
      imageLoadFailed: 'Failed to load image. Please refresh to try again.',
    },
    export: {
      exportAllMetrics: 'Export all metrics as XLSX',
      exportUnavailable: 'Export Unavailable',
      loading: 'Loading...',
    },
  },
  filopodiaTracks: {
    title: 'Tracks',
    resetHint: 'Reset the track view',
    trails: 'Trails',
    tail: 'Frames back',
    head: 'Frames ahead',
    width: 'Trail width',
    hideEnded: 'Hide trails of ended tracks',
    anchor: 'Follow',
    anchorTip: 'Tip',
    anchorMiddle: 'Middle',
    numbers: 'Track numbers',
    fill: 'Outline fill',
    colorBy: 'Colour by',
    colorTrack: 'Track',
    colorLength: 'Length',
    colorDuration: 'Duration',
    frames: '{{count}} fr.',
    minFrames: 'Shortest track (frames)',
    onlySelected: 'Only the selected track',
    loadFailed: 'The tracks could not be loaded.',
    refreshFailed:
      'The tracks could not be read again. Shown is their last known state.',
    empty:
      'No tracks yet. They appear once every frame is segmented and the video has been tracked.',
    sort: 'Sort by',
    sortNumber: 'Number',
    sortStart: 'First frame',
    sortDuration: 'Duration',
    sortLength: 'Mean length',
    rowHint:
      '{{id}}, frames {{from}}–{{to}}. Click to select, click its timeline to go to that frame.',
    untracked: '{{count}} outlines in this video have no track.',
    selected: 'Track {{number}}',
    goFirst: 'Go to its first frame',
    goLast: 'Go to its last frame',
    deselect: 'Deselect',
    detailFrames: 'Frames',
    detailMissing: 'Missing frames',
    detailLength: 'Mean length (min–max)',
    detailNow: 'Length on this frame',
    estimate:
      'Lengths are estimated from the saved outlines for viewing. Use the export for measurements.',
  },
  microtubule: {
    instancePanel: 'Microtubule Instances',
    instance: 'Microtubule',
    hideInstance: 'Hide microtubule',
    showInstance: 'Show microtubule',
    renameInstance: 'Rename microtubule',
    hideAll: 'Hide all',
    showAll: 'Show all',
    type: {
      set: 'Set type',
      setForSelected: 'Set type for {{count}} selected',
      none: 'None',
      newLabel: 'New label…',
      renameLabel: 'Rename label',
      deleteLabel: 'Delete label',
      manageLabels: 'Type labels',
      labelName: 'Name',
      labelNamePlaceholder: 'e.g. alpha-tubulin',
      labelColor: 'Colour',
      labelDialogDescription: 'Name the tubulin type and pick a colour.',
      updated: 'Microtubule type updated',
      updateFailed: 'Failed to update microtubule type',
      createFailed: 'Failed to create label',
      renameFailed: 'Failed to rename label',
      deleteFailed: 'Failed to delete label',
      loadFailed: 'Failed to load type labels',
      duplicateName: 'A label with this name already exists',
    },
    color: {
      label: 'Colour:',
      byInstance: 'Instance',
      byLabel: 'Label',
    },
  },
  sperm: {
    instancePanel: 'Sperm Instances',
    instance: 'Sperm',
    newInstance: 'New Instance',
    unassigned: 'Unassigned',
    unclassified: 'Unclassified',
    part: {
      head: 'Head',
      midpiece: 'Midpiece',
      tail: 'Tail',
    },
    setAsHead: 'Set as Head',
    setAsMidpiece: 'Set as Midpiece',
    setAsTail: 'Set as Tail',
    assignTo: 'Assign to',
    export: {
      description:
        'Export sperm morphology measurements (head, midpiece, tail lengths) to Excel.',
      calibration: 'Calibration Factor',
      instances: 'instances',
      polylines: 'polylines',
      button: 'Export Sperm Metrics',
      failed: 'Failed to export sperm metrics',
    },
  },
  feedback: {
    buttonTitle: 'Send feedback',
    buttonLabel: 'Report a bug or idea',
    buttonAriaLabel: 'Open feedback form',
    title: 'Send feedback',
    subtitle: 'Found a bug or have an idea? Tell us — we read every report.',
    typeBug: 'Bug report',
    typeFeature: 'Feature request',
    titleLabel: 'Title',
    titlePlaceholder: 'Short summary',
    bodyLabel: 'Details',
    bodyPlaceholder:
      'Steps to reproduce, what you expected, screenshots if relevant...',
    submit: 'Submit',
    submittedSuccess: 'Thanks! Your feedback was sent.',
    submitFailed: "Couldn't send feedback",
    submittedNoEmail:
      'Thanks! Your feedback was recorded (email notification is pending).',
    attachmentStoreFailed:
      "Your report was sent, but the attached file couldn't be stored — please try attaching it again.",
    attachmentPrompt:
      'Drag a file here, or click to select — a screenshot or the video/ND2 your report is about (up to 50 GB)',
    attachmentTooLarge: 'File too large — limit is 50 GB',
    attachmentInvalidType: 'Unsupported file type (image, video or ND2 only)',
    removeAttachment: 'Remove attachment',
    uploading: 'Uploading…',
  },
  editor: {
    channelSwitcher: {
      title: 'Channels',
      detectionSource: 'Segmentation source',
    },
    kymograph: {
      title: 'Kymograph',
      sourceChannel: 'Source channel',
      computing: 'Computing kymograph…',
      downloadPng: 'PNG',
      showKymograph: 'Show kymograph',
      axisTime: 'Time (frames)',
      axisAlong: 'Along microtubule (px) →',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      fit: 'Fit to view',
      empty: 'Kymograph could not be computed.',
      velocityComputing: 'Analysing velocities…',
      widthLabel: 'Intensity width',
      widthHint:
        'Width (px) of the band sampled around each trajectory for signal vs. background intensity.',
      minIntensityLabel: 'Min. intensity',
      minIntensityHint:
        'Hide trajectories dimmer than this many raw intensity counts above their own local background. Absolute — independent of how the kymograph is scaled for display — but not comparable between channels. Empty or 0 shows all.',
      lineWidthLabel: 'Line width',
      lineWidthHint:
        'Width (px) of the line sampled along the microtubule, measured across it. 1 samples a single pixel.',
      lineReduceLabel: 'Across width',
      lineReduceHint:
        'How the pixels across the line width become one value. Mean matches ImageJ; max is brighter but biased by single hot pixels.',
      lineReduceMean: 'Mean',
      lineReduceMax: 'Max',
      colVelocity: 'Net velocity',
      colRunLength: 'Run length (µm)',
      colRunTime: 'Run time (s)',
      colIntensity: 'Intensity (signal−bg)',
      colEdge: 'Edge',
      colBright: 'Bright',
      brightHint:
        'Intensity outlier — likely a multi-motor aggregate, not a single motor.',
      colSnr: 'SNR',
      edge: {
        left: 'Reaches the left end (continues off the microtubule)',
        right: 'Reaches the right end (continues off the microtubule)',
        both: 'Reaches both ends',
        none: 'Stays within the microtubule',
      },
      timeEdge: {
        first:
          'Reaches the first frame (may have started before the recording)',
        last: 'Reaches the last frame (may continue after the recording)',
        both: 'Reaches the first and the last frame',
        none: 'Starts and ends within the recording',
      },
      noBlobs: 'No moving particles detected',
      velocityFailed: 'Velocity detection failed.',
      filteredHidden:
        '{{count}} non-processive trajectory(ies) below 0.01 µm/s hidden.',
      dimHidden:
        '{{count}} trajectory(ies) below {{threshold}} counts above background hidden.',
      unmeasuredKept:
        '{{count}} trajectory(ies) could not be measured — the intensity floor was not applied to them.',
      downloadTracks: 'Velocity CSV',
      uncalibrated:
        'No pixel-size / frame-interval calibration — velocities shown in px/frame.',
    },
    channels: {
      toggleVisibility: 'Toggle channel visibility',
      editColor: 'Edit colour',
      opacity: 'Channel opacity',
      renameHint: 'Double-click to rename',
      renameFailed: 'Rename failed',
      renameTooLong: 'Name too long (max 128 chars)',
      colorDialog: {
        title: 'Channel colour:',
        description:
          'Pick how this channel tints the composite overlay. White renders the underlying grayscale unchanged.',
        customLabel: 'Custom',
      },
    },
    windowLevel: {
      title: 'Display',
      channel: 'Channel',
      min: 'Min',
      max: 'Max',
      brightness: 'Brightness',
      contrast: 'Contrast',
      reset: 'Reset',
      histogram: 'Histogram',
      auto: 'Auto',
      autoHint:
        "Fit Min and Max to this frame, like ImageJ's Auto. Press again to saturate more.",
      smooth: 'Smooth image',
      smoothHint:
        'Blend neighbouring pixels when zoomed in. Turn off to see each image pixel as a sharp square.',
    },
    frameNavigation: {
      frame: 'Frame',
      play: 'Play',
      pause: 'Pause',
      buffering: 'Buffering…',
    },
  },

  // Project folder hierarchy (file-explorer-style organisation of the gallery)
  folders: {
    folder: 'Folder',
    home: 'Home',
    newFolder: 'New folder',
    createFolder: 'Create folder',
    create: 'Create',
    folderName: 'Folder name',
    folderNamePlaceholder: 'e.g. Experiment A',
    rename: 'Rename',
    renameFolder: 'Rename folder',
    deleteFolder: 'Delete folder',
    deleteFolderConfirm:
      'Delete folder "{{name}}"? This will permanently delete {{projects}} project(s) and {{subfolders}} subfolder(s). {{shared}} shared project(s) will return to root.',
    moveTo: 'Move to…',
    moveToRoot: 'Root (no folder)',
    openFolder: 'Open folder {{name}}',
    empty: 'Empty folder',
    created: 'Folder created',
    renamed: 'Folder renamed',
    deleted: 'Folder deleted',
    moved: 'Moved successfully',
    moveSkipped: 'Move skipped — no access to that project',
    movePartial: 'Moved {{moved}} project(s); {{skipped}} skipped (no access)',
    moveAllSkipped: '{{count}} project(s) skipped — no access',
    deletePartial:
      'Deleted {{deleted}} project(s); {{failed}} failed. Folder kept; retry the failures.',
    duplicateName: 'A folder with this name already exists here',
    cannotMoveIntoSelf:
      'A folder cannot be moved into itself or its own subfolder',
  },
  automatedEssays: {
    rerun: 'Run again',
    rerunHint:
      'Run this folder again using the files already on the server — no re-upload needed. Uploaded files are kept for 30 days after a run, and for as long as a recorded channel or a well has not been measured, or a channel has no role.',
    rerunStarted: 'The run has been queued again.',
    rerunFailed: 'Could not start the run again.',
    rerunNotMeasurable:
      'This folder cannot be measured, so nothing was run; its card says why.',
    rerunUnavailable:
      'The analysis service could not read the folder right now, so nothing was started and the run is unchanged. Try again later.',
    rerunInputGone:
      'The uploaded files are no longer stored, so this folder cannot be run again. Upload it again to measure it.',
    rerunConfirm:
      'Run this folder again? It uses the files already stored on the server.',
    rerunConfirmReplace:
      'Run this folder again? The current result will be replaced — download it first if you want to keep it.',
    navLabel: 'Automated Essays',
    title: 'Automated Essays',
    subtitle:
      'Upload a folder of .nd2 well recordings to measure microtubule length and intensity for every well.',
    dragFolder: 'Drag a folder of .nd2 wells here',
    dropHere: 'Drop the folder to add it',
    selectFolder: 'Select folder',
    onlyNd2: 'Only .nd2 well recordings are processed.',
    filesSelected: '{{count}} .nd2 file(s) selected',
    clear: 'Clear',
    uploadAndProcess: 'Upload & process',
    flatField: 'Correct uneven illumination (flat field)',
    flatFieldHint:
      "Measures how brightly each point of the field is lit from the channel's own solution fields and divides the background-subtracted intensities by it, so a microtubule in a corner reads like one in the centre. Raw intensity columns stay as recorded; a channel without solution fields is not corrected.",
    uploading: 'Uploading… {{percent}}%',
    jobStarted: 'Upload complete — processing started',
    uploadFailed: 'Upload failed',
    downloadFailed: 'Could not start the download',
    yourRuns: 'Your runs',
    noRuns: 'No runs yet. Upload a folder to get started.',
    fileCount: '{{count}} file(s)',
    mtCount: '{{count}} microtubules',
    deviceDegraded: 'CPU (GPU unavailable)',
    deviceDegradedHint:
      'This run was supposed to use the GPU but could not reach it, so it ran on the CPU and took far longer. Please report this.',
    deviceBusy: 'CPU (GPU busy)',
    deviceBusyHint:
      'The shared GPU was busy for the whole wait, so this ran on the CPU and took longer. Nothing is wrong — no need to report it.',
    download: 'Download',
    delete: 'Delete',
    deleteConfirm:
      'Delete this run and its uploaded files? This cannot be undone.',
    deleteConfirmKept:
      'The run left a recorded channel or a well unmeasured, and these files are its only copy.',
    deleteConfirmZip:
      'The result zip is deleted too; download it first if you want to keep it.',
    deleteFailed: 'Could not delete the run',
    noNd2Found: 'No .nd2 well recordings found in that folder',
    someIgnored: 'Using {{kept}} of {{total}} files (only .nd2 is processed)',
    tooManyFiles:
      '{{count}} files selected, but at most {{max}} can be uploaded at once. Upload the folder in parts.',
    answerChannels: 'Answer',
    awaitingChannels:
      'This folder needs answers about its channels before it can be measured. Nothing runs until you answer.',
    stoppedForChannels:
      'This run stopped because the folder needs answers about its channels. Answer them to run it; the uploaded files are still stored.',
    channelsAsked:
      'Upload complete — answer the questions about the folder’s channels to start the run.',
    notMeasurable:
      'Upload complete, but this folder cannot be measured; its card says why.',
    channelsPending:
      'Upload complete — the server could not read the folder’s channels yet. It keeps trying, then starts the run by itself or asks you on the job’s card.',
    awaitingChannelsPending:
      'Waiting until the server can read the folder’s channels. The run then starts by itself, or you are asked here.',
    channelsChanged:
      'The questions about this folder have changed since its last run (the analysis was updated). Answer the new questions to run it again; nothing runs until you do.',
    rerunChannelsAsked:
      'Nothing was started: the folder now asks questions about its channels. Answer them to run it again.',
    notice: {
      unmeasured:
        '{{channel}} was recorded but not measured. The raw files stay until you delete the run.',
      noSolution:
        'No solution channel for {{channel}}: the solution column is empty, so its intensities cannot be corrected for uneven illumination.',
      focusUncalibrated:
        '{{channel}}: the focus check is not calibrated for this channel, scores only.',
      saturated:
        '{{channel}}: {{p}} % of pixels under microtubules are saturated.',
      noMicrotubules: 'Wells without microtubules ({{count}}): {{wells}}.',
      layoutRefused:
        'Channels without a role ({{count}}): {{channels}}. They need one before this folder can be measured. Nothing was measured; the raw files are kept.',
      mainChannel:
        'results.csv holds {{channel}} ({{rule}}). Every other measured channel has its own table.',
      wellsNotMeasured:
        'Not measured, {{reason}}: {{wells}}. The raw files stay until you delete the run.',
      flatField:
        '{{channel}}: intensities corrected for uneven illumination from {{solution}} ({{count}} field(s), corners at {{corner}} % of the centre, profile {{profile}}).',
      flatNotApplied:
        '{{channel}}: intensities not corrected for uneven illumination, {{reason}}.',
      wellsSkipped: 'Wells left out as you answered ({{count}}): {{wells}}.',
      answerNoLongerApplies:
        'An earlier answer was not used, because the folder no longer asks it: {{reason}}.',
    },
    noticeRule: {
      lowestWavelength: 'lowest wavelength, chosen without asking',
      answer: 'your choice',
      memory: 'remembered from an earlier folder',
      onlyMeasurable: 'the only measured channel the measured wells have',
    },
    wellReason: {
      recordedTwice: 'recorded twice and nobody chose which recording counts',
      missingPart: 'without {{channels}}, which the other wells have',
      filesDoNotFit:
        'the files do not fit together into one recording, or show other positions or another frame size',
      untimed:
        'recorded more than once, and the files cannot be paired by acquisition time (no usable time in {{files}})',
      framesDiffer: 'the measured channels hold different numbers of frames',
      unreadable:
        'a file could not be read, or the files do not show the same fields',
      segmentationFailed: 'segmentation failed at every position',
      other: 'for another reason',
    },
    flatReason: {
      noSolution: 'there is no solution channel',
      weakSolution:
        'the solution fields are too dim for a reliable profile: a small error in the camera offset would distort it',
      badFit: 'the solution fields give no usable illumination profile',
      notSmooth:
        'the solution fields are not smooth (a bubble, an edge or debris)',
      saturated: 'the solution fields are saturated (overexposed)',
      offsetMismatch:
        'the solution fields were recorded with another camera setting',
      otherLine:
        'the solution channel chosen for it does not name the same laser line',
      other: 'the solution fields could not be used',
    },
    answerReason: {
      roleByRule:
        'the role of {{target}}, answered “{{answer}}”; the rules now settle it',
      oneMainChannel:
        'the main channel, answered “{{answer}}”; {{main}} is now the only measured channel a measured well has',
      partnerByRule:
        'the solution channel of {{target}}, answered “{{answer}}”; the rules now pair it with {{solution}}',
      noPartner:
        'the solution channel of {{target}}, answered “{{answer}}”; the rules now give it none',
      notMeasured:
        'the solution channel of {{target}}, answered “{{answer}}”; {{target}} is no longer measured',
      wellComplete:
        'well {{target}}, answered “{{answer}}”; it no longer lacks a channel the run reads, so it is not left out',
      wellRefused:
        'well {{target}}, answered “{{answer}}”; the well cannot be measured (see the line on wells not measured)',
      notAsked: '{{question}} {{target}}, answered “{{answer}}”',
    },
    channels: {
      title: 'Channels of {{name}}',
      titleUnnamed: 'Channels of the uploaded folder',
      intro:
        'Answer these questions about the folder’s channels. The run starts once nothing is left to ask; until then nothing is measured.',
      nextRound:
        'Your answers settled the previous questions; these follow from them.',
      loading: 'Reading the folder…',
      colChannel: 'Channel',
      colRole: 'Role',
      roleOpen: 'to be answered',
      role: {
        trace: 'trace (the microtubules are found on it)',
        measure: 'measure (intensity under the microtubules)',
        solution: 'solution (signal in the solution)',
        skip: 'skip (not used)',
      },
      by: {
        rule: 'from its name',
        user: 'your answer',
        memory: 'remembered',
        default: 'default',
      },
      reason: {
        unknown: 'its name does not say what it is',
        two_roles: 'its name names more than one role',
        conflict_config: 'its name and its optical configuration disagree',
        conflict_light: 'its name and its light path disagree',
        conflict_wavelength: 'its name and its excitation wavelength disagree',
        two_trace: 'more than one channel looks like the trace channel',
        no_trace: 'no channel was recognised as the trace channel',
        twice_in_file:
          'it is recorded twice in one file, so it can only be skipped',
        only_refused_wells:
          'only wells whose files cannot be read or do not make one recording have it, so no well the run measures has it and it can only be skipped',
        other: 'its role is not clear',
      },
      q1: 'What is {{name}}?',
      q2: 'Which channel goes into results.csv? Every other measured channel gets a table of its own.',
      q3: 'Which solution channel belongs to {{channel}}?',
      q3None: 'none (the solution column stays empty)',
      q5: 'Well {{well}} was recorded more than once. Which recording counts?',
      q5Recording: 'recording {{n}}',
      q5Both: 'both',
      q5Detail: '{{time}} · positions: {{positions}} · {{files}}',
      timeUnknown: 'time not recorded',
      q6: 'Well {{well}} lacks {{channels}}.',
      q6Measure: 'measure what it has',
      q6Skip: 'leave the well unmeasured',
      q6TraceMissing:
        'Without a channel to find the microtubules on, the well can only be left unmeasured.',
      q6MainMissing:
        'Without {{channel}}, the main channel (the one in results.csv), the well can only be left unmeasured.',
      allWells: 'All {{count}} wells:',
      suggested: {
        lowestWavelength: 'suggested: the lowest wavelength',
        noSolution: 'suggested: no solution channel',
        other: 'suggested',
      },
      submit: 'Submit answers',
      later: 'Answer later',
      started: 'Answers saved — the run has started.',
      invalid: 'These answers do not fit this folder:',
      failed: 'The answers could not be saved. Try again.',
      unavailable:
        'The folder cannot be read right now. Try again later; the job keeps waiting.',
      inputGone:
        'The uploaded files are no longer stored, so these questions cannot be answered.',
      changed:
        'This job has changed in the meantime. Close this window and open it again.',
      questionsChanged:
        'The questions about this folder have changed since they were asked (the analysis was updated). Please answer the new ones:',
      nothingToAsk:
        'The run stopped for questions about the channels, but the folder, read again, raises none. Run it again: the run reads the folder afresh.',
      answersIgnored:
        'The analysis service took the run without your answers (it is older than the channel questions), so the job is marked failed. Run it again once the service has been updated.',
      startedNoQuestions:
        'The server has read the folder’s channels: nothing needs answering, and the run has started.',
    },
    error: {
      emptyOutput:
        'The run finished with nothing measured in results.csv, so nothing was packaged. Run it again — the uploaded files are still stored.',
      channelsExpired:
        'Nobody answered the questions about this folder’s channels before its uploaded files expired, so they were removed. Upload the folder again to measure it.',
      channelsUnread:
        'The server could not read this folder’s channels for 6 hours, so nothing was run. Use Run again to try once more; the uploaded files are still stored.',
      answersIgnored:
        'The analysis service took this run without your answers about the channels (it is older than the questions), so its result is not used. Run it again once the service has been updated.',
    },
    status: {
      queued: 'Queued',
      running: 'Processing',
      completed: 'Completed',
      failed: 'Failed',
      awaiting_channels: 'Needs answers',
      readingChannels: 'Reading channels',
    },
  },
  kymographEditor: {
    openFromVideoEditor: 'Kymographs',
    viewer: {
      panHint:
        'Scroll to zoom · drag empty space (Select tool) or middle-drag to pan',
    },
    source: {
      auto: 'Auto',
      edited: 'Edited',
      manual: 'Manual',
    },
    overlay: {
      trajectoryTitle: 'Trajectory {{n}} ({{source}})',
      changedFrame: 'The microtubule changed on this frame',
      extendFromEnd: 'Click to extend the trajectory from this end',
    },
    metrics: {
      title: 'Metrics',
      colSource: 'Source',
      pending: 'Updating…',
      unmeasured: 'Not measured: fewer than 2 points lie on current frames.',
      empty: 'No trajectories on this kymograph.',
    },
    trackList: {
      empty:
        'This video has no tracked microtubules. Use "Show kymograph" on a polyline in the video editor to view an untracked one.',
      edited: 'Edited',
      needsReview: 'Needs review',
      frames: 'Frames {{first}}–{{last}}',
      untracked: 'Untracked polyline · frame {{frame}}',
      untrackedNoFrame: 'Untracked polyline',
      orphansTitle: 'Orphaned edits',
      orphansHint:
        'These saved trajectories lost their microtubule when the video was re-tracked. Attach them to the open microtubule or delete them. They are not exported.',
      orphanSummary:
        '{{channel}} · trajectories: {{count}} · from frame {{frame}}',
      orphanSummaryFrameDeleted:
        '{{channel}} · trajectories: {{count}} · from a deleted frame',
      attachHere: 'Attach to {{label}}',
      attachBlocked: '{{label}} already has saved trajectories on {{channel}}',
      attachDirty: 'Save or undo your changes first',
      attachPending:
        'The video is still being segmented or tracked. These trajectories may return to their microtubule by themselves. They can be attached once that has finished; reload this page then.',
      delete: 'Delete',
      confirmDeleteTitle: 'Delete these orphaned trajectories?',
      confirmDeleteBody:
        'They are removed for everyone in this project. This cannot be undone.',
    },
    unsaved: {
      title: 'Save trajectory changes?',
      description:
        'The trajectories on this kymograph have unsaved changes. If you continue without saving, they will be lost.',
      saveAndContinue: 'Save and continue',
      discard: 'Discard changes',
    },
    conflict: {
      title: 'Someone else changed these trajectories',
      body: 'Another user saved this kymograph after you opened it. Reload to see their version; your unsaved changes here will be discarded.',
      geometryTitle: 'The microtubule changed in the video',
      geometryBody:
        'The microtubule changed in the video after this kymograph was loaded. Reload to see the current kymograph; your unsaved changes here will be discarded.',
      keepEditing: 'Keep editing',
      reload: 'Reload',
      leftBehind:
        'The last trajectory change you made before leaving that kymograph could not be stored.',
      existsTitle: 'This microtubule already has saved trajectories',
      existsBody:
        'Attach the orphaned trajectories to a microtubule that has none on this channel, or delete one of the sets first.',
      orphanTitle: 'These orphaned trajectories have changed',
      orphanBody:
        'Someone changed or deleted them after this page listed them, or they returned to their microtubule. Reload the list to see them as they are now; the kymograph open here keeps its changes.',
      orphanHoldsTrack:
        'Earlier edits of this microtubule on this channel are under Orphaned edits. Attach them here (undo your changes first) or delete them, then try again. Your unsaved changes are kept.',
      orphanedMeanwhile:
        'Not accepted: no microtubule in the video matches these trajectories any more, so they have moved to Orphaned edits. Attach them to a microtubule there, or delete them.',
    },
    shortcuts: {
      categories: {
        tools: 'Tools',
        edit: 'Editing',
        view: 'View',
        navigation: 'Navigation',
      },
      select: 'Select trajectories and vertices',
      draw: 'Draw a trajectory: click to add points, double-click or Enter to finish. Start on an end of the selected trajectory to extend it',
      split: 'Split: click a trajectory, then two points of a line across it',
      merge: 'Merge: click a point on one trajectory, then on another',
      deleteTrajectory: 'Delete the selected trajectory',
      deleteVertex: 'Delete a vertex',
      insertVertex: 'Insert a vertex on the selected trajectory',
      undo: 'Undo',
      redo: 'Redo',
      save: 'Save',
      prevTrack: 'Previous microtubule',
      nextTrack: 'Next microtubule',
      finishDraft: 'Finish the trajectory or extension being drawn',
      cancel: 'Cancel drawing, merging or cutting',
      rightClickVertex: 'Right-click a vertex',
      shiftClickSegment: 'Shift+click a segment',
      deleteTool: 'Delete tool: click a trajectory to delete it',
      cycleTools: 'Next tool',
      cycleToolsBack: 'Previous tool',
      zoomIn: 'Zoom in',
      zoomOut: 'Zoom out',
      fit: 'Fit to view',
      toggleTrajectories: 'Show or hide the trajectories',
      help: 'Show the keyboard shortcuts',
      footerNote:
        'These shortcuts work in the kymograph editor when you are not typing in a field or choosing from an open list.',
    },
    rail: {
      select: 'Select',
      draw: 'Draw trajectory',
      split: 'Split',
      merge: 'Merge',
      delete: 'Delete trajectory',
    },
    sidebar: {
      trajectories: 'Trajectories',
    },
    trajectories: {
      hide: 'Hide trajectories',
      show: 'Show trajectories',
      hiddenNote:
        'The trajectories are hidden. Press {{key}} or the eye to show them; choosing a tool shows them too. Delete, Undo and Redo wait until then.',
      historyHidden: 'Show the trajectories to undo or redo',
    },
    display: {
      autoHint:
        "Fit Min and Max to this kymograph, like ImageJ's Auto. Press again to saturate more.",
      windowUnavailable:
        'Min and Max need the raw intensities of the kymograph, which this server does not send yet. Brightness and Contrast still apply.',
      windowFailed:
        'The raw intensities of this kymograph could not be read, so Min and Max are not available. Brightness and Contrast still apply.',
    },
    modeInstructions: {
      select: {
        select: 'Click a trajectory to select it; drag its points to move them',
        vertices:
          'Shift-click the selected trajectory to add a point; right-click a point to delete it',
      },
      draw: {
        start: 'Click to place the first point',
        extend:
          'Or click an end of the selected trajectory to extend it from there',
        next: 'Click to add points',
        finish: 'Double-click or Enter finishes; Esc cancels',
      },
      split: {
        select: '1. Click a trajectory to select it',
        first: '2. Click where the cut line starts',
        second:
          '3. Click where it ends: the trajectory is cut where the line crosses it',
        cancel: 'Esc steps back',
      },
      merge: {
        first: '1. Click a point on one trajectory',
        second:
          '2. Click a point on the other: the earlier one is kept up to its point, the later one from its point',
        cancel: 'Esc cancels',
      },
      delete: {
        click: 'Click a trajectory to delete it',
        undo: 'Ctrl+Z brings it back',
      },
    },
    statusBar: {
      trajectories: 'Trajectories:',
      points: 'Points:',
      selected: 'Selected:',
      hidden: 'Trajectories hidden',
    },
    header: {
      backToProject: 'Back to project',
      videoEditor: 'Video editor',
      previousTrack: 'Previous microtubule',
      nextTrack: 'Next microtubule',
      previous: 'Previous',
      next: 'Next',
      position: 'Microtubule {{current}} of {{total}}',
      goToTrack: 'Go to microtubule (1–{{total}})',
      saved: 'Saved',
      unsaved: 'Unsaved changes',
      saving: 'Saving…',
      readOnly: 'Read only: untracked polyline',
      save: 'Save',
      undo: 'Undo',
      redo: 'Redo',
      revert: 'Revert to automatic',
      revertTitle: 'Revert to automatic detection?',
      revertBody:
        'This deletes the saved trajectories of this microtubule on this channel for everyone in the project, and discards unsaved changes here. The kymograph goes back to automatic detection.',
      redetect: 'Re-detect',
      redetectTitle: 'Replace the trajectories with a new automatic detection?',
      redetectBody:
        'Every trajectory on this kymograph is replaced. You can undo this with Ctrl+Z.',
      redetecting: 'Detecting…',
      detection: 'Detection',
      minIntensityRedetect: 'Applies when you Re-detect.',
      tools: 'Trajectory tools',
      downloadMatrix: 'Intensity CSV',
      downloadTracksMeasuring:
        'Available once the trajectories have been measured again',
    },
    page: {
      loading: 'Loading microtubules…',
      loadFailed: "Could not load this video's microtubules.",
      channelCoverage:
        'This channel has no picture on some of the video’s frames, so there is no kymograph for it.',
      trackGone:
        'That microtubule is no longer in the video (it was re-tracked).',
      saved: 'Trajectories saved',
      saveFailed: 'Saving failed. Your changes are still here.',
      transientBanner:
        'This polyline is not tracked across frames. You can view its kymograph, but its trajectories cannot be saved.',
      pointsDropped:
        'Points on {{count}} deleted frame(s) were removed from the trajectories.',
    },
    review: {
      banner:
        'Frames changed since these trajectories were saved: {{count}}. Check them, then Accept. Saving also marks them as checked.',
      accept: 'Accept',
      acceptDisabled: 'Save or undo your changes first',
      acceptWaitsForImage: 'Wait until the kymograph image has updated',
      accepted: 'Marked as checked',
    },
    refusal: {
      min_vertices: 'A trajectory needs at least 2 points.',
      not_increasing: 'Each point must be later in time than the previous one.',
      not_earlier:
        'When extending the start of a trajectory, each point must be earlier in time than the previous one.',
      duplicate_row: 'There is already a point on this frame.',
      outside_span:
        'Shift-click between two points of the selected trajectory.',
      too_many_points:
        'This trajectory already has the maximum number of points ({{max}}).',
      too_many_trajectories:
        'This kymograph already has the maximum number of trajectories ({{max}}).',
      same_time_index: 'Cannot connect two points on the same frame.',
      endpoint: 'Cannot split at the end of a trajectory.',
      no_crossing:
        'The line does not cross the selected trajectory. Click two points on either side of it.',
      not_found: 'That trajectory no longer exists.',
      piece_dropped: 'A piece shorter than 2 points was removed.',
    },
  },
  segmenter: {
    dashboard: {
      title: 'Segmenter',
      subtitle: 'Few-shot, self-trained polygon annotation datasets',
      newDataset: 'New dataset',
      noDatasets: 'No datasets yet.',
      createFirst: 'Create your first dataset',
      deleteDataset: 'Delete dataset',
      imageCount: '{{count}} image(s)',
      createDialogTitle: 'New dataset',
      createDialogDescription:
        "Datasets group unlabeled images you'll annotate with your own classes.",
      nameLabel: 'Dataset name',
      namePlaceholder: 'e.g. Nuclei — round 1',
      creating: 'Creating…',
      create: 'Create',
      deleteConfirmTitle: 'Delete dataset?',
      deleteConfirmDescription:
        'This permanently deletes "{{name}}", all of its images, classes, and annotations. This cannot be undone.',
      cancel: 'Cancel',
      deleting: 'Deleting…',
      delete: 'Delete',
      loadFailed: 'Failed to load datasets',
      created: 'Dataset created',
      createFailed: 'Failed to create dataset',
      deleted: 'Dataset deleted',
      deleteFailed: 'Failed to delete dataset',
    },
    datasetDetail: {
      backLabel: 'Back to datasets',
      loading: 'Loading…',
      imageCount: '{{count}} image(s)',
      noImages: 'No images yet. Drop some above to get started.',
      annotated: 'Annotated',
      deleteImage: 'Delete image',
      deleteConfirmTitle: 'Delete image?',
      deleteConfirmDescription:
        'This permanently deletes "{{name}}" and its annotation. This cannot be undone.',
      cancel: 'Cancel',
      deleting: 'Deleting…',
      delete: 'Delete',
      loadFailed: 'Failed to load dataset',
      deleteFailed: 'Failed to delete image',
    },
    upload: {
      skippedVideo:
        '{{count}} file(s) skipped — the segmenter accepts static images only',
      success: '{{count}} image(s) uploaded',
      partialFail:
        '{{uploaded}} uploaded, {{failed}} failed — check format/size',
      failed: 'Upload failed',
    },
    classes: {
      panelTitle: 'Classes',
      newClass: 'New class',
      loading: 'Loading classes…',
      empty: 'No classes yet. Create one to start annotating.',
      renameLabel: 'Rename class',
      deleteLabel: 'Delete class',
      unclassified: 'Unclassified',
      unknown: 'Unknown class',
      activeClass: 'Active class',
      pickerEmpty: 'No classes yet — create one below before drawing.',
      dialogTitleCreate: 'New class',
      dialogTitleRename: 'Rename class',
      dialogDescription:
        'Give the class a name and a colour used to render its polygons.',
      nameLabel: 'Class name',
      namePlaceholder: 'e.g. Nucleus',
      colorLabel: 'Colour',
      cancel: 'Cancel',
      create: 'Create',
      save: 'Save',
      loadFailed: 'Failed to load classes',
      createFailed: 'Failed to create class',
      nameClash: 'A class with that name already exists',
      renameFailed: 'Failed to rename class',
      deleteFailed: 'Failed to delete class',
    },
    editor: {
      missingRouteParams: 'Missing dataset or image id in the route.',
      back: 'Back',
      selectMode: 'Select',
      drawPolygon: 'Draw polygon',
      editVertices: 'Edit vertices',
      deletePolygon: 'Delete polygon',
      undo: 'Undo',
      redo: 'Redo',
      zoomOut: 'Zoom out',
      zoomIn: 'Zoom in',
      resetView: 'Reset view',
      save: 'Save',
      saveUnsaved: 'Save*',
      saved: 'Annotation saved',
      saveFailed: 'Failed to save annotation',
      loadFailed: 'Failed to load annotation',
      saveDisabledLoadError:
        "Saving is disabled until this image's annotation loads successfully, to avoid overwriting your saved work with an empty one.",
      retry: 'Retry',
      imageLoadFailed: 'Failed to load image',
      imageAlt: 'Image to annotate',
      minVertices: 'A polygon needs at least 3 points',
    },
    polygonList: {
      title: 'Polygons ({{count}})',
      empty:
        'No polygons yet. Switch to "Draw polygon" and click on the image.',
      instance: 'Instance {{id}}',
      points: '{{count}} pts',
      changeClass: 'Change class',
      delete: 'Delete polygon',
    },
  },
  kymographProject: {
    view: { label: 'Show', frames: 'Frames', kymographs: 'Kymographs' },
    channel: 'Channel',
    loading: 'Loading kymographs…',
    section: {
      frames: 'Frames: {{count}}',
      microtubules: 'Microtubules: {{count}}',
      microtubulesUnknown: 'Microtubules: –',
      edited: 'Edited: {{count}}',
      needsReview: 'Needs review: {{count}}',
      channelMissing:
        'This video has no {{channel}} channel; showing {{fallback}}.',
      empty: 'No tracked microtubules in this video.',
      loadFailed: 'Could not load the microtubules of this video.',
      retry: 'Retry',
      showMore: 'Show more ({{count}})',
    },
    card: {
      open: 'Open {{label}} in the kymograph editor',
      pending: 'Rendering…',
      unavailable: 'No preview',
      edited: 'Edited',
      needsReview: 'Needs review',
    },
  },
  videoTracking: {
    panelTitle: 'Cross-frame tracking',
    state: {
      pending: 'Waiting',
      running: 'Running',
      failed: 'Failed',
    },
    exportsWait:
      'An export of these videos waits until their tracking has finished, so that it includes track IDs (and microtubule growth rates).',
    failedHint:
      'A video whose tracking failed has no track IDs (and no microtubule growth rates). Segmenting any of its frames again tracks it again.',
    doneToast: 'Tracking of {{name}} finished',
    failedToast: 'Tracking of {{name}} failed: the video has no track IDs',
    exportWaitStatus: 'Waiting for the tracking of {{videos}} to finish…',
    exportNoticeRunning:
      'Tracking of {{videos}} has not finished yet. The export waits for it, so that it includes track IDs (and microtubule growth rates).',
    exportNoticeFailed:
      'Tracking of {{videos}} failed: these videos are exported without track IDs (and microtubule growth rates).',
    exportFailedToast:
      'Exported without track IDs, because their tracking failed: {{videos}}',
  },
  admin: {
    navLabel: 'Administration',
    usersTitle: 'Registered users',
    usersDescription:
      'Pick a user to sign in as, for debugging and support. Every session is recorded in the audit log.',
    searchPlaceholder: 'Search by e-mail or username',
    columnUsername: 'Username',
    columnProjects: 'Projects',
    columnRegistered: 'Registered',
    badgeAdmin: 'Admin',
    logInAs: 'Log in as',
    cannotImpersonateSelf: 'This is your own account.',
    cannotImpersonateAdmin: 'Administrator accounts cannot be impersonated.',
    impersonateFailed: 'Could not sign in as this user.',
    loadUsersFailed: 'Could not load the user list.',
    moduleToggleFailed: 'Could not change the module access.',
    noUsersFound: 'No users match this search.',
    pageOf: 'Page {{page}} of {{total}}',
    nextPage: 'Next',
    notAuthorizedTitle: 'Administrator access required',
    notAuthorizedDescription:
      'This page is only available to platform administrators.',
    impersonationBannerTitle: 'Support session.',
    impersonationBannerViewing: 'You are viewing the account of',
    impersonationBannerSignedInAs: '— signed in as',
    returnToUserList: 'Return to user list',
    stopImpersonationFailed: 'Could not end the support session.',
  },
};

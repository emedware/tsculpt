# Spec Delta

## Purpose
Represent tessellated models as reusable visual scenes for architecture, product presentation and interactive applications.

## ADDED Requirements

### Requirement: Independent visualization
Importing tsculpt/visualization SHALL expose one visualization target and GLB format in browser and CLI. A single model SHALL export with neutral material defaults and unchanged triangle detail without requiring a profile, texture, camera or light. Parent-only use SHALL load no optimization provider, budget controls or LOD processing.

#### Scenario: Simple model
- **WHEN** a user exports a plain house with only visualization imported
- **THEN** one GLB preserves the source triangles without asking for a platform or budget

#### Scenario: Mixed workflows
- **WHEN** a user switches from printing to visualization
- **THEN** print settings remain saved and print diagnostics do not run on the visual output

### Requirement: Surface appearance
Users SHALL be able to assign base color, metallic and roughness factors, transparency and optional texture references by surface. Preparation SHALL preserve corner UVs, offer explicit planar mapping and support flat and smooth normals with hard boundaries. UV coverage SHALL be required only for consumers that need it.

#### Scenario: Glazed window
- **WHEN** the glass has a translucent material and the frame uses a mapped texture
- **THEN** the decoded primitives retain distinct materials, transparency, shading and frame UV seams without requiring UVs on the glass

### Requirement: Scene composition
Scenes SHALL support named hierarchical transforms, reusable mesh instances, perspective or orthographic cameras and directional, point or spot lights. Cyclic node references SHALL be rejected with their path.

#### Scenario: Repeated windows
- **WHEN** two storeys place the same window resource at different local transforms
- **THEN** the decoded nodes retain their parents, share one mesh resource and have the expected world placements

#### Scenario: Presentation view
- **WHEN** a scene adds an orthographic camera and directional light
- **THEN** the decoded scene retains their parameters and orientation without modifying the model geometry

### Requirement: Validated static GLB
The writer SHALL serialize indexed triangles, normals, assigned material groups, applicable UVs, embedded referenced textures and scene nodes. Automatic checks SHALL block invalid indices, nonfinite attributes, missing assets and incomplete required UVs before publication.

#### Scenario: Missing texture
- **WHEN** a surface refers to an unavailable image
- **THEN** the error identifies the material and resource and no file is published

#### Scenario: Unit conversion
- **WHEN** a scene with declared millimetre units is exported
- **THEN** a GLB reader reports matching world dimensions in metres and consistent winding

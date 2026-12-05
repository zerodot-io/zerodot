{{- define "zerodot.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 40 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{- define "zerodot.selector" -}}
app.kubernetes.io/name: {{ .root.Chart.Name }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "zerodot.labels" -}}
{{ include "zerodot.selector" . }}
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .root.Chart.Name .root.Chart.Version }}
{{- end -}}

{{- define "zerodot.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}
{{- end -}}

{{- define "zerodot.secretName" -}}
{{- .Values.secrets.existingSecret | default (printf "%s-secrets" (include "zerodot.fullname" .)) -}}
{{- end -}}

{{/* Pod settings that every Deployment has. Service links are off: they add variables such as
     ZERODOT_API_PORT=tcp://..., which the apps would read as settings. */}}
{{- define "zerodot.podCommon" -}}
enableServiceLinks: false
automountServiceAccountToken: false
{{- with .Values.imagePullSecrets }}
imagePullSecrets: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with .Values.affinity }}
affinity: {{- toYaml . | nindent 2 }}
{{- end }}
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  runAsGroup: 1000
  fsGroup: 1000
  seccompProfile: { type: RuntimeDefault }
{{- end -}}

{{- define "zerodot.containerSecurity" -}}
securityContext:
  allowPrivilegeEscalation: false
  capabilities: { drop: [ALL] }
{{- end -}}

{{- define "zerodot.envFrom" -}}
envFrom:
  - configMapRef: { name: {{ include "zerodot.fullname" . }}-env }
  - secretRef: { name: {{ include "zerodot.secretName" . }} }
{{- end -}}

{{/* A change of settings restarts the pods. A change in an existing Secret does not. */}}
{{- define "zerodot.checksums" -}}
checksum/env: {{ include (print .Template.BasePath "/configmap.yaml") . | sha256sum }}
checksum/secret: {{ include (print .Template.BasePath "/secret.yaml") . | sha256sum }}
{{- end -}}

{{/* /healthz says the process runs. /readyz says Postgres and Valkey answer. Migrations run before
     the server listens, so the start probe gives them 5 minutes. */}}
{{- define "zerodot.probes" -}}
startupProbe:
  httpGet: { path: /healthz, port: http }
  periodSeconds: 5
  failureThreshold: 60
livenessProbe:
  httpGet: { path: /healthz, port: http }
  periodSeconds: 10
  timeoutSeconds: 5
readinessProbe:
  httpGet: { path: /readyz, port: http }
  periodSeconds: 5
  timeoutSeconds: 3
  failureThreshold: 3
{{- end -}}

{{- define "zerodot.sharedMounts" -}}
volumeMounts:
  - { name: node-packages, mountPath: /nodes }
  {{- if .Values.blobs.existingClaim }}
  - { name: blobs, mountPath: /blobs }
  {{- end }}
{{- end -}}

{{/* Node packages: each pod installs its own copy at start, from the list in Postgres. */}}
{{- define "zerodot.sharedVolumes" -}}
volumes:
  - name: node-packages
    emptyDir: {}
  {{- if .Values.blobs.existingClaim }}
  - name: blobs
    persistentVolumeClaim: { claimName: {{ .Values.blobs.existingClaim }} }
  {{- end }}
{{- end -}}

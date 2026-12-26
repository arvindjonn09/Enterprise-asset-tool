"use client";

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { Camera, Check, Images, LoaderCircle, RotateCcw, Trash2, Upload, ZoomIn } from "lucide-react";
import { assetModelOptional, assetTypeRequiresSpecs, assetTypes } from "@/lib/assets/asset-specs";
import { evaluateFrameQuality, type QualityResult } from "@/lib/operations/camera-quality";
import { queueStocktakeItem } from "@/lib/operations/stocktake-offline";
import { DiskEditor } from "@/components/assets/asset-register-fields";
import { assetPlaces, type StorageDisk } from "@/lib/assets/desktop-register";
import { StocktakeModelField, StocktakePhotoText, type PhotoReferenceData } from "./stocktake-photo-fields";

type PhotoStatus = "uploaded" | "processing" | "matched" | "unexpected" | "unregistered" | "needs_review" | "duplicate" | "error";
type PostPhotoAction = (action: string, body: Record<string, unknown>, reportError?: (message: string) => void) => Promise<boolean>;
type Photo = {
  id: string;
  fileName: string;
  status: PhotoStatus;
  detectedSerial: string;
  rawText: string;
  confidence: number;
  error: string;
  assetTag: string;
  assetLocation: string;
  assetStatus: string;
  deviceType: string;
  brand: string;
  model: string;
  reviewedAt: string;
  photoUrl: string;
};
type Batch = {
  id: string;
  status: "draft" | "queued" | "processing" | "completed" | "failed";
  error: string;
  total: number;
  processed: number;
  createdAt: string;
  photos: Photo[];
};
type CameraQuality = QualityResult | "checking" | "capturing";
type NativeScanDetail = { base64?: string; mimeType?: string; code?: string; brand?: string; model?: string; serial?: string; deviceType?: string };

const guide = { left: 0.1, top: 0.25, width: 0.8, height: 0.5 };
const qualityMessages: Record<CameraQuality, string> = {
  checking: "Align the laptop label inside the box…",
  too_dark: "More light needed",
  too_bright: "Reduce glare on the label",
  too_blurry: "Photo is blurry — hold still",
  ready: "Hold steady…",
  capturing: "Capturing label…",
};

const sections: Array<{ status: PhotoStatus; title: string }> = [
  { status: "matched", title: "Already listed in stock" },
  { status: "unexpected", title: "Already listed at another location" },
  { status: "unregistered", title: "New devices" },
  { status: "needs_review", title: "Needs manual confirmation" },
  { status: "error", title: "Photos needing manual details" },
  { status: "duplicate", title: "Duplicate photos" },
];

export function StocktakePhotoBatch({ stocktakeId, location, queueScope, onQueue, onChanged }: { stocktakeId: string; location: string; queueScope: string; onQueue: () => void; onChanged: () => void }) {
  const inputId = useId();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState("");
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [lastAddedPhotoId, setLastAddedPhotoId] = useState("");
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCamera, setSelectedCamera] = useState(() => typeof window === "undefined" ? "" : localStorage.getItem("stocktake-camera") || "");
  const [barcode, setBarcode] = useState("");
  const [photoType, setPhotoType] = useState("");
  const [photoQuantity, setPhotoQuantity] = useState(1);
  const [retryingPhotoId, setRetryingPhotoId] = useState("");
  const [quality, setQuality] = useState<CameraQuality>("checking");
  const videoRef = useRef<HTMLVideoElement>(null);
  const isCapturingRef = useRef(false);
  const cooldownRef = useRef(false);
  const cooldownTimerRef = useRef<number | undefined>(undefined);
  const notifyChanged = useEffectEvent(onChanged);

  useEffect(() => {
    if (!cameraStream) return;
    const video = videoRef.current;
    if (video) {
      video.srcObject = cameraStream;
      void video.play().catch(() => setMessage("The camera preview could not start. Use Upload photos instead."));
    }
    return () => cameraStream.getTracks().forEach((track) => track.stop());
  }, [cameraStream]);

  useEffect(() => () => window.clearTimeout(cooldownTimerRef.current), []);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/stocktake-photos?stocktakeId=${encodeURIComponent(stocktakeId)}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to load photo batches.");
      const next = (result.batches || []) as Batch[];
      setBatches(next);
      setSelectedId((current) => current && next.some((batch) => batch.id === current) ? current : next[0]?.id || "");
      setRetryingPhotoId((current) => current && next.some((batch) => batch.photos.some((photo) => photo.id === current && ["uploaded", "processing"].includes(photo.status))) ? current : "");
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load photo batches.");
    } finally {
      setLoading(false);
    }
  }, [stocktakeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load());
    return () => window.clearTimeout(timer);
  }, [load]);
  const processing = batches.some((batch) => batch.status === "queued" || batch.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => void load().then(() => notifyChanged()), 2500);
    return () => window.clearInterval(timer);
  }, [load, processing]);

  async function uploadPhotos(files: FileList | File[] | null, detectedCode = barcode, processAfterUpload = false, detectedType = photoType, detectedBrand = "", detectedModel = "") {
    const selectedFiles = files ? Array.from(files) : [];
    if (!selectedFiles.length) return false;
    setMessage("");
    let batchId = batches.find((batch) => batch.status === "draft")?.id || "";
    let uploadedOnline = false;
    let savedOffline = false;
    let failed = false;
    for (let index = 0; index < selectedFiles.length; index++) {
      setUploading(`Uploading ${index + 1} of ${selectedFiles.length}…`);
      const form = new FormData();
      const clientId = crypto.randomUUID();
      form.set("stocktakeId", stocktakeId);
      if (batchId) form.set("batchId", batchId);
      form.set("clientId", clientId);
      form.set("capturedAt", new Date().toISOString());
      if (detectedCode.trim()) form.set("code", detectedCode.trim());
      if (detectedType) form.set("deviceType", detectedType);
      if (detectedBrand) form.set("brand", detectedBrand);
      if (detectedModel) form.set("model", detectedModel);
      form.set("quantity", String(photoQuantity));
      form.set("photo", selectedFiles[index]);
      try {
        if (!navigator.onLine) throw new TypeError("Offline");
        const response = await fetch("/api/stocktake-photos", { method: "POST", body: form });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) { setMessage(result.error || `Unable to upload ${selectedFiles[index].name}.`); failed = true; break; }
        batchId = result.batchId;
        uploadedOnline = true;
        setSelectedId(batchId);
      } catch (error) {
        if (!(error instanceof TypeError) && navigator.onLine) { setMessage(error instanceof Error ? error.message : "Unable to upload photo."); failed = true; break; }
        await queueStocktakeItem({ id: clientId, scope: queueScope, stocktakeId, kind: "photo", payload: { stocktakeId, clientId, capturedAt: new Date().toISOString(), ...(detectedCode.trim() ? { code: detectedCode.trim() } : {}), ...(detectedType ? { deviceType: detectedType } : {}), ...(detectedBrand ? { brand: detectedBrand } : {}), ...(detectedModel ? { model: detectedModel } : {}), quantity: photoQuantity }, file: selectedFiles[index], fileName: selectedFiles[index].name, createdAt: new Date().toISOString() });
        savedOffline = true;
        setMessage("Offline: photo saved and queued for synchronisation. Generate device details after it uploads to run OCR.");
        onQueue();
      }
    }
    setBarcode("");
    setUploading("");
    if (processAfterUpload && uploadedOnline && !savedOffline && !failed && batchId) {
      try { return await post("queue", { batchId }); }
      catch (error) {
        await load();
        setMessage(error instanceof Error ? error.message : "The photo uploaded, but OCR could not start. Generate device details to retry.");
        return false;
      }
    }
    await load();
    onChanged();
    return !failed && (uploadedOnline || savedOffline);
  }

  const receiveNativeScan = useEffectEvent(async (detail: NativeScanDetail) => {
    if (!detail.base64) return setMessage("The scanner did not return a photo. Please scan the label again.");
    try {
      setMessage("Equipment label confirmed. Uploading photo…");
      const bytes = Uint8Array.from(atob(detail.base64), (character) => character.charCodeAt(0));
      const file = new File([bytes], `stocktake-${Date.now()}.jpg`, { type: detail.mimeType || "image/jpeg" });
      const saved = await uploadPhotos([file], detail.code || detail.serial || "", true, detail.deviceType || photoType, detail.brand || "", detail.model || "");
      if (saved) setMessage("Photo captured.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The scanned photo could not be uploaded.");
    }
  });

  useEffect(() => {
    const listener = (event: Event) => void receiveNativeScan((event as CustomEvent<NativeScanDetail>).detail || {});
    window.addEventListener("asset-native-scan", listener);
    return () => window.removeEventListener("asset-native-scan", listener);
  }, []);

  async function startCamera(deviceId = selectedCamera) {
    if (navigator.userAgent.includes("AssetManagementAndroid")) {
      setMessage("Opening the smart equipment scanner…");
      window.location.href = "assetmanagement://scan";
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("Camera capture is unavailable. Use Upload photos instead.");
      return;
    }
    try {
      setMessage("Starting camera…");
      setQuality("checking");
      cameraStream?.getTracks().forEach((track) => track.stop());
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } } });
      setCameraStream(stream);
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "videoinput");
      setCameras(devices);
      const activeId = stream.getVideoTracks()[0]?.getSettings().deviceId || deviceId;
      if (activeId) { setSelectedCamera(activeId); localStorage.setItem("stocktake-camera", activeId); }
      setMessage("");
    } catch {
      setMessage("Camera access was blocked or unavailable. Allow camera access for this app in Android Settings, check that the device Camera access switch is on, then try again.");
    }
  }

  async function detectBarcode(blob: Blob) {
    type DetectorInstance = { detect(source: ImageBitmap): Promise<Array<{ rawValue: string }>> };
    type Detector = { new (options?: { formats?: string[] }): DetectorInstance; getSupportedFormats?(): Promise<string[]> };
    const DetectorClass = (window as typeof window & { BarcodeDetector?: Detector }).BarcodeDetector;
    if (!DetectorClass || !window.createImageBitmap) return "";
    let image: ImageBitmap | undefined;
    try {
      const requested = ["code_128", "code_39", "qr_code", "ean_13"];
      const supported = await DetectorClass.getSupportedFormats?.();
      const formats = supported ? requested.filter((format) => supported.includes(format)) : [];
      image = await createImageBitmap(blob);
      const results = await new DetectorClass(formats.length ? { formats } : undefined).detect(image);
      return results[0]?.rawValue || "";
    }
    catch { return ""; }
    finally { image?.close(); }
  }

  async function capturePhoto(processAfterUpload = false) {
    if (isCapturingRef.current || cooldownRef.current) return false;
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight) {
      setMessage("Wait for the camera preview, then try again.");
      return false;
    }
    isCapturingRef.current = true;
    setQuality("capturing");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")?.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (!blob) {
        setMessage("The photo could not be captured. Try again or use Upload photos.");
        return false;
      }
      const detectedCode = barcode.trim() || await detectBarcode(blob);
      if (detectedCode && !barcode) {
        setMessage(`Barcode detected: ${detectedCode.toUpperCase()}`);
      } else if (!detectedCode) {
        setMessage("Checking for a computer brand, barcode, or serial number…");
        const form = new FormData();
        form.set("action", "validate");
        form.set("photo", new File([blob], "camera-check.jpg", { type: "image/jpeg" }));
        const response = await fetch("/api/stocktake-photos", { method: "POST", body: form });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          setMessage(result.error || "The device label could not be checked. Try again.");
          return false;
        }
        if (!result.valid) {
          setMessage("No computer brand, barcode, or serial number found. Keep the device label inside the guide box.");
          return false;
        }
      }
      const saved = await uploadPhotos([new File([blob], `stocktake-${Date.now()}.jpg`, { type: "image/jpeg" })], detectedCode, processAfterUpload);
      if (saved && processAfterUpload) setCameraStream(null);
      return saved;
    } finally {
      isCapturingRef.current = false;
      cooldownRef.current = true;
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = window.setTimeout(() => { cooldownRef.current = false; setQuality("checking"); }, 2000);
    }
  }

  const autoCapture = useEffectEvent(() => { void capturePhoto(true); });

  useEffect(() => {
    if (!cameraStream) return;
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 200;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    let animationFrame = 0;
    let lastSample = 0;
    let readyFrames = 0;
    const analyze = (time: number) => {
      animationFrame = window.requestAnimationFrame(analyze);
      const video = videoRef.current;
      if (!context || !video || !video.videoWidth || !video.videoHeight || !video.clientWidth || !video.clientHeight
        || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || time - lastSample < 100
        || isCapturingRef.current || cooldownRef.current) return;
      lastSample = time;
      const videoAspect = video.videoWidth / video.videoHeight;
      const displayAspect = video.clientWidth / video.clientHeight;
      let visibleWidth = video.videoWidth;
      let visibleHeight = video.videoHeight;
      let visibleLeft = 0;
      let visibleTop = 0;
      if (videoAspect > displayAspect) {
        visibleWidth = video.videoHeight * displayAspect;
        visibleLeft = (video.videoWidth - visibleWidth) / 2;
      } else if (videoAspect < displayAspect) {
        visibleHeight = video.videoWidth / displayAspect;
        visibleTop = (video.videoHeight - visibleHeight) / 2;
      }
      context.drawImage(video,
        visibleLeft + visibleWidth * guide.left, visibleTop + visibleHeight * guide.top,
        visibleWidth * guide.width, visibleHeight * guide.height,
        0, 0, canvas.width, canvas.height);
      const result = evaluateFrameQuality(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      readyFrames = result === "ready" ? readyFrames + 1 : 0;
      setQuality(result);
      if (readyFrames >= 3) { readyFrames = 0; autoCapture(); }
    };
    animationFrame = window.requestAnimationFrame(analyze);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [cameraStream]);

  async function post(action: string, body: Record<string, unknown>, reportError: (message: string) => void = setMessage): Promise<boolean> {
    if (action === "retry") setRetryingPhotoId(String(body.photoId || ""));
    setMessage(action === "retry" ? "Retrying this photo…" : action === "save" ? "" : "Saving…");
    const response = await fetch("/api/stocktake-photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...body }),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    const confirmedSave = result?.created === true || (result?.created === false && result?.alreadyListed === true);
    if (!response || (response.ok && action === "save" && !confirmedSave)) {
      if (action === "retry") setRetryingPhotoId("");
      setMessage("");
      reportError("Could not confirm the update. Check your connection and reload the stocktake page before retrying.");
      return false;
    }
    if (!response.ok) {
      if (action === "retry") setRetryingPhotoId("");
      setMessage("");
      reportError(result?.error || "Unable to update this photo batch.");
      return false;
    }
    await load();
    if (action === "save") {
      if (result.created) setLastAddedPhotoId(String(body.photoId));
      setMessage(result.created
        ? `Device added to stock${result.assetTag ? ` (${result.assetTag})` : ""}.`
        : "This device is already listed in stock.");
    } else {
      setMessage("");
    }
    onChanged();
    return true;
  }

  async function remove(photoId: string) {
    if (!window.confirm("Delete this photo? This cannot be undone.")) return;
    const response = await fetch(`/api/stocktake-photos?photoId=${encodeURIComponent(photoId)}`, { method: "DELETE" });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      setMessage(result.error || "Unable to remove this photo.");
      return;
    }
    setMessage("Photo deleted.");
    await load();
    onChanged();
  }

  const selected = batches.find((batch) => batch.id === selectedId) || batches[0];
  return <section className="stocktake-photo-panel" aria-labelledby={`${inputId}-title`}>
    <div className="photo-panel-heading">
      <div><h3 id={`${inputId}-title`}><Images size={17} />Photo stocktake</h3><p>Upload device-label photos, then generate and review every device.</p></div>
      {batches.length > 1 && <select aria-label="Photo batch" value={selected?.id || ""} onChange={(event) => setSelectedId(event.target.value)}>
        {batches.map((batch, index) => <option key={batch.id} value={batch.id}>Batch {batches.length - index} · {batch.status.replaceAll("_", " ")}</option>)}
      </select>}
    </div>
    <div className="photo-capture-actions">
      <button className="photo-action" type="button" onClick={() => void startCamera()}><Camera size={17} />Take photo</button>
      <label className="photo-action" htmlFor={`${inputId}-upload`}><Upload size={17} />Upload photos</label>
      <input id={`${inputId}-upload`} className="photo-input" type="file" accept="image/*" multiple onChange={(event) => { void uploadPhotos(event.currentTarget.files); event.currentTarget.value = ""; }} />
    </div>
    {cameraStream && <div className="camera-capture" role="group" aria-label="Camera preview">
      {cameras.length > 1 && <label><span>Camera</span><select value={selectedCamera} onChange={(event) => { const id = event.target.value; setSelectedCamera(id); localStorage.setItem("stocktake-camera", id); void startCamera(id); }}>{cameras.map((camera, index) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${index + 1}`}</option>)}</select></label>}
      <div className="camera-preview">
        <video ref={videoRef} autoPlay muted playsInline />
        <div className="camera-guide-box" data-status={quality} aria-hidden="true" />
        <div className="camera-quality-message" aria-live="polite">{qualityMessages[quality]}</div>
      </div>
      <div className="camera-metadata"><label><span>Barcode (scanner or manual)</span><input className="uppercase placeholder:normal-case" value={barcode} onChange={(event) => setBarcode(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void capturePhoto(); } }} autoComplete="off" placeholder="Scan, then press Enter to capture" /></label><label><span>Type (optional)</span><input value={photoType} onChange={(event) => setPhotoType(event.target.value)} placeholder="e.g. Charger" /></label><label><span>Quantity</span><input type="number" min="1" max="10000" value={photoQuantity} onChange={(event) => setPhotoQuantity(Number(event.target.value) || 1)} /></label></div>
      <div><button className="primary" type="button" disabled={quality === "capturing" || !!uploading} onClick={() => void capturePhoto()}><Camera size={17} />Capture photo</button><button type="button" onClick={() => setCameraStream(null)}>Cancel</button></div>
    </div>}
    <small className="photo-guidance">Keep the serial label close, sharp, and inside the frame. Up to 40 photos; 15 MB each.</small>
    {(loading || uploading) && <div className="photo-progress" role="status"><LoaderCircle className="spin" size={16} />{uploading || "Loading photos…"}</div>}
    {message && <div className="photo-message" role="status">{message}</div>}
    {loadError && <div className="photo-message error" role="alert">{loadError}</div>}
    {selected?.status === "draft" && <DraftBatch batch={selected} onRemove={(id) => void remove(id)} onProcess={() => void post("queue", { batchId: selected.id })} />}
    {(selected?.status === "queued" || selected?.status === "processing") && <div className="photo-processing" role="status">
      <LoaderCircle className="spin" size={20} /><strong>{retryingPhotoId ? "Retrying this photo…" : "Generating device details…"}</strong><span>{retryingPhotoId ? "The other photo results remain unchanged." : `${selected.processed} of ${selected.total} photos processed. You can leave this page.`}</span>
    </div>}
    {selected?.status === "failed" && <div className="photo-message error">{selected.error || "Photo processing stopped. Retry the affected photos."}</div>}
    {(selected?.status === "completed" || !!retryingPhotoId) && <PhotoResults batch={selected} retryingPhotoId={retryingPhotoId} lastAddedPhotoId={lastAddedPhotoId} location={location} onPost={post} onRemove={(id) => void remove(id)} />}
    {!!batches.length && <small className="photo-retention">Photos are private to your organisation and retained for 30 days for review.</small>}
  </section>;
}

function DraftBatch({ batch, onRemove, onProcess }: { batch: Batch; onRemove: (id: string) => void; onProcess: () => void }) {
  return <>{!!batch.photos.length && <div className="draft-photo-grid">{batch.photos.map((photo) => <div key={photo.id}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={photo.photoUrl} alt={`Uploaded serial label ${photo.fileName}`} />
    <button type="button" onClick={() => onRemove(photo.id)} aria-label={`Remove ${photo.fileName}`}><Trash2 size={15} /></button>
  </div>)}</div>}
    {!!batch.photos.length && <button type="button" className="primary process-photos" onClick={onProcess}><Check size={17} />Generate device details from {batch.photos.length} photo{batch.photos.length === 1 ? "" : "s"}</button>}
  </>;
}

function PhotoResults({ batch, retryingPhotoId, lastAddedPhotoId, location, onPost, onRemove }: { batch: Batch; retryingPhotoId: string; lastAddedPhotoId: string; location: string; onPost: PostPhotoAction; onRemove: (id: string) => void }) {
  const [referenceData, setReferenceData] = useState<PhotoReferenceData | null>();
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/assets", { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setReferenceData(data?.referenceData ?? null); })
      .catch(() => { if (!controller.signal.aborted) setReferenceData(null); });
    return () => controller.abort();
  }, []);
  const alreadyListed = batch.photos.filter((photo) => ["matched", "unexpected"].includes(photo.status)).length;
  const manual = batch.photos.filter((photo) => ["unregistered", "needs_review", "error"].includes(photo.status)).length;
  const retryingPhoto = batch.photos.find((photo) => photo.id === retryingPhotoId);
  return <div className="photo-results"><div className="photo-result-summary"><strong>{batch.photos.length - (retryingPhoto ? 1 : 0)} device photo{batch.photos.length - (retryingPhoto ? 1 : 0) === 1 ? "" : "s"} ready</strong><span>{alreadyListed} already listed · {manual} need details{retryingPhoto ? " · 1 retrying" : ""}</span></div>{retryingPhoto && <details open><summary>Retrying photo <span>1</span></summary><div className="photo-result-list"><article className="photo-result processing">
    <a href={retryingPhoto.photoUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${retryingPhoto.fileName}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={retryingPhoto.photoUrl} alt={`Serial label from ${retryingPhoto.fileName}`} /><ZoomIn size={16} />
    </a><div><strong>Generating device details…</strong><span>Only this photo is being processed.</span></div>
  </article></div></details>}{sections.map((section) => {
    const photos = batch.photos.filter((photo) => photo.status === section.status);
    if (!photos.length) return null;
    return <details key={section.status} open>
      <summary>{section.title} <span>{photos.length}</span></summary>
      <div className="photo-result-list">{photos.map((photo) => <PhotoResult key={photo.id} photo={photo} referenceData={referenceData} justAdded={photo.id === lastAddedPhotoId} location={location} onPost={onPost} onRemove={onRemove} />)}</div>
    </details>;
  })}</div>;
}

function PhotoResult({ photo, location, referenceData, justAdded, onPost, onRemove }: { photo: Photo; referenceData: PhotoReferenceData | null | undefined; justAdded: boolean; location: string; onPost: PostPhotoAction; onRemove: (id: string) => void }) {
  const [selectedDeviceType, setDeviceType] = useState<string>();
  const deviceType = selectedDeviceType ?? photo.deviceType;
  const modelOptional = assetModelOptional(deviceType);
  const [brand, setBrand] = useState(photo.brand);
  const [model, setModel] = useState(photo.model);
  const [storageDisks,setStorageDisks]=useState<StorageDisk[]>([]);
  const [storageKnown,setStorageKnown]=useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const needsDetails = ["needs_review", "unregistered", "error"].includes(photo.status);
  const isExisting = ["matched", "unexpected", "duplicate"].includes(photo.status);
  return <article className={`photo-result ${photo.status}`}>
    <a href={photo.photoUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${photo.fileName}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.photoUrl} alt={`Serial label from ${photo.fileName}`} /><ZoomIn size={16} />
    </a>
    <div>
      <strong>{photo.assetTag || [photo.brand, photo.model].filter(Boolean).join(" ") || photo.detectedSerial || "Could not read device details"}</strong>
      {[photo.deviceType, photo.brand, photo.model].filter(Boolean).length > 0 && <span>{[photo.deviceType, photo.brand, photo.model].filter(Boolean).join(" · ")}</span>}
      {photo.detectedSerial && <span>Serial: {photo.detectedSerial}</span>}
      {isExisting && photo.assetTag && <><span className="already-listed">{justAdded ? "Added to stock" : "Already listed in stock"}</span><span>{photo.assetLocation || "No registered location"} · {photo.assetStatus}</span></>}
      {photo.error && <small>{photo.error}</small>}
      {photo.confidence > 0 && <small>OCR confidence: {Math.round(photo.confidence)}%</small>}
      <StocktakePhotoText text={photo.rawText || ""} />
      {needsDetails && <form className="photo-device-form" onSubmit={async (event) => {
        event.preventDefault();
        if (saving) return;
        const values = Object.fromEntries(new FormData(event.currentTarget));
        setSaving(true);
        setSaveError("");
        try {
          await onPost("save", { photoId: photo.id, ...values, storageDisks, storageKnown }, setSaveError);
        } finally {
          setSaving(false);
        }
      }}>
        <label><span>Device type</span><select name="deviceType" required value={deviceType} onChange={event => setDeviceType(event.currentTarget.value)}><option value="">Select type</option>{assetTypes.map((type) => <option key={type}>{type}</option>)}</select></label>
        <label><span>Brand</span><input name="brand" required value={brand} onChange={(event) => setBrand(event.target.value)} placeholder="e.g. Lenovo" /></label>
        <StocktakeModelField brand={brand} deviceType={deviceType} model={model} optional={modelOptional} catalogue={referenceData === null ? null : referenceData?.modelOptions} onChange={setModel} />
        <label><span>Serial number</span><input name="serialNumber" className="uppercase placeholder:normal-case" required minLength={5} defaultValue={photo.detectedSerial} placeholder="Enter serial number" /></label>
        <label><span>Condition</span><select name="condition" defaultValue="Good">{["New", "Good", "Fair", "Damaged", "Unusable", "Not working"].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label><span>Processor</span><input name="processor" placeholder="Enter if known" /></label>
        <label><span>RAM</span><input name="ram" placeholder="Enter if known" /></label>
        <label><span>Asset owner</span><select name="assetOwner"><option value="">NA (not recorded)</option>{referenceData?.assetOwners.map(owner=><option key={owner}>{owner}</option>)}</select></label>
        <label><span>Place</span><select name="place" defaultValue="Instock">{assetPlaces.map(place=><option key={place}>{place}</option>)}</select></label>
        <DiskEditor disks={storageDisks} known={storageKnown} change={(disks,known)=>{setStorageDisks(disks);setStorageKnown(known);}}/>
        <small>Stock location: {location}.{assetTypeRequiresSpecs(deviceType) ? " Processor, RAM and storage are required." : " Processor, RAM and storage are optional for this device type."}</small>
        {saveError && <small className="photo-message error" role="alert">{saveError}{modelOptional && saveError === "Add this brand and model in Administration before registering the asset." ? " You can also leave the model blank for this device type." : ""}</small>}
        <div><button type="submit" className="primary" disabled={saving}>{saving ? "Saving stock…" : "Update stock"}</button><button type="button" disabled={saving} title="Run OCR again" onClick={() => void onPost("retry", { photoId: photo.id })}><RotateCcw size={15} />Retry</button></div>
      </form>}
      <button type="button" className="photo-delete" disabled={saving} onClick={() => onRemove(photo.id)}><Trash2 size={15} />Delete photo</button>
    </div>
  </article>;
}

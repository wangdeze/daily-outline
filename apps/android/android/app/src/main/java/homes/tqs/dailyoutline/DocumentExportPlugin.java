package homes.tqs.dailyoutline;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.util.Base64InputStream;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "DocumentExport")
public class DocumentExportPlugin extends Plugin {
    private static final String TEMP_FILE_KEY = "stagedFileName";
    private final AtomicBoolean exporting = new AtomicBoolean();

    @PluginMethod
    public void saveFile(PluginCall call) {
        String filename = call.getString("filename");
        String mimeType = call.getString("mimeType");
        String base64 = call.getString("base64");
        if (
            filename == null ||
            filename.trim().isEmpty() ||
            base64 == null ||
            !("application/zip".equals(mimeType) || "application/json".equals(mimeType))
        ) {
            call.reject("导出文件信息不完整");
            return;
        }
        if (!exporting.compareAndSet(false, true)) {
            call.reject("已有导出正在进行");
            return;
        }

        // Capacitor saves pending activity-call arguments when Android recreates the activity.
        call.getData().remove("base64");
        File staged = null;
        try {
            staged = File.createTempFile("daily-outline-export-", ".tmp", getContext().getCacheDir());
            try (
                InputStream input = new Base64InputStream(
                    new ByteArrayInputStream(base64.getBytes(StandardCharsets.US_ASCII)), Base64.DEFAULT
                );
                OutputStream output = new FileOutputStream(staged)
            ) {
                copy(input, output);
            }
            call.getData().put(TEMP_FILE_KEY, staged.getName());
        } catch (IOException | SecurityException error) {
            finishExport(staged);
            call.reject("无法准备导出文件");
            return;
        }

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, filename);
        File pendingFile = staged;
        getActivity().runOnUiThread(() -> {
            try {
                startActivityForResult(call, intent, "onDocumentCreated");
            } catch (ActivityNotFoundException | IllegalStateException | SecurityException error) {
                finishExport(pendingFile);
                call.reject("无法打开系统文件保存界面");
            }
        });
    }

    @ActivityCallback
    private void onDocumentCreated(PluginCall call, ActivityResult result) {
        if (call == null) {
            exporting.set(false);
            return;
        }
        String stagedFileName = call.getString(TEMP_FILE_KEY);
        File staged = stagedFileName == null ? null : new File(getContext().getCacheDir(), stagedFileName);
        if (result.getResultCode() == Activity.RESULT_CANCELED) {
            finishExport(staged);
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null ||
            !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) || staged == null) {
            finishExport(staged);
            call.reject("系统未返回保存位置");
            return;
        }
        execute(() -> writeDocument(call, staged, uri));
    }

    private void writeDocument(PluginCall call, File staged, Uri uri) {
        try (
            InputStream input = new FileInputStream(staged);
            OutputStream output = getContext().getContentResolver().openOutputStream(uri, "w")
        ) {
            if (output == null) {
                throw new IOException("No output stream for document");
            }
            copy(input, output);
        } catch (IOException | SecurityException error) {
            call.reject("无法写入所选位置");
            return;
        } finally {
            finishExport(staged);
        }
        call.resolve(new JSObject().put("saved", true));
    }

    private void finishExport(File staged) {
        if (staged != null) {
            staged.delete();
        }
        exporting.set(false);
    }

    private static void copy(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
            output.write(buffer, 0, count);
        }
    }
}
